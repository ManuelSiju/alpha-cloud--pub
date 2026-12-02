'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const logger = require('../utils/logger');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '../../data/database.db');

let db;

function getDb() {
  if (!db) throw new Error('Database not initialized. Call initializeDatabase() first.');
  return db;
}

async function initializeDatabase() {
  const dbDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = 10000');
  db.pragma('temp_store = MEMORY');

  runMigrations(db);
  logger.info('Database initialized', { path: DB_PATH });
}

/**
 * Applies pending migrations in order, each in its own transaction. A failing
 * migration is rolled back completely and stops startup (the server exits, so
 * `make update` sees it unhealthy and returns to the previous version).
 * `extra` lets tests add migrations.
 */
function runMigrations(db, extra = []) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const migrations = [
    {
      version: 1,
      sql: `
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tailscale_email TEXT UNIQUE NOT NULL,
          tailscale_device_id TEXT,
          name TEXT NOT NULL,
          role TEXT DEFAULT 'user' CHECK(role IN ('user', 'admin')),
          storage_quota_gb INTEGER DEFAULT 50,
          pin_hash TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_seen DATETIME,
          settings TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS files (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          filename TEXT NOT NULL,
          original_name TEXT NOT NULL,
          file_path TEXT NOT NULL,
          file_type TEXT NOT NULL,
          mime_type TEXT,
          size_bytes INTEGER,
          uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          storage_location TEXT DEFAULT 'hot',
          is_deleted INTEGER DEFAULT 0,
          thumbnail_path TEXT,
          metadata TEXT DEFAULT '{}',
          UNIQUE(file_path)
        );

        CREATE TABLE IF NOT EXISTS faces (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
          person_id INTEGER,
          person_name TEXT,
          bounding_box TEXT,
          embedding TEXT,
          confidence REAL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS torrents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          torrent_hash TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          status TEXT DEFAULT 'downloading',
          progress REAL DEFAULT 0,
          size_bytes INTEGER,
          download_rate INTEGER DEFAULT 0,
          upload_rate INTEGER DEFAULT 0,
          save_path TEXT,
          added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          completed_at DATETIME,
          metadata TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS activity_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          resource_type TEXT,
          resource_id INTEGER,
          ip_address TEXT,
          user_agent TEXT,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
          metadata TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          device_name TEXT,
          tailscale_ip TEXT,
          last_active DATETIME DEFAULT CURRENT_TIMESTAMP,
          is_active INTEGER DEFAULT 1
        );

        CREATE INDEX IF NOT EXISTS idx_files_uploaded_by ON files(uploaded_by);
        CREATE INDEX IF NOT EXISTS idx_files_file_type ON files(file_type);
        CREATE INDEX IF NOT EXISTS idx_files_uploaded_at ON files(uploaded_at);
        CREATE INDEX IF NOT EXISTS idx_faces_file_id ON faces(file_id);
        CREATE INDEX IF NOT EXISTS idx_faces_person_id ON faces(person_id);
        CREATE INDEX IF NOT EXISTS idx_activity_log_user_id ON activity_log(user_id);
        CREATE INDEX IF NOT EXISTS idx_activity_log_timestamp ON activity_log(timestamp);
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      `,
    },
    {
      // Background job queue (thumbnails, video metadata, faces) and upload
      // keys so a retried upload never creates a second copy.
      version: 2,
      sql: `
        CREATE TABLE IF NOT EXISTS jobs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL,
          payload TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'done', 'failed')),
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          run_after DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_error TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs(status, run_after);

        ALTER TABLE files ADD COLUMN upload_key TEXT;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_files_upload_key ON files(uploaded_by, upload_key)
          WHERE upload_key IS NOT NULL;
      `,
    },
    {
      // Resumable uploads (tus protocol): one row per file being uploaded in
      // pieces. The bytes so far live in a temp file; the row survives restarts
      // so the phone can continue where it stopped.
      version: 3,
      sql: `
        CREATE TABLE IF NOT EXISTS upload_sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          upload_key TEXT,
          filename TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          temp_path TEXT,
          file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_upload_sessions_key ON upload_sessions(user_id, upload_key)
          WHERE upload_key IS NOT NULL;
      `,
    },
    {
      // People found by face recognition (one row per face group): the name
      // the family gave them, whether they're hidden (strangers), and which
      // family member it is ("This is me"). Faces point here by person_id.
      version: 4,
      sql: `
        CREATE TABLE IF NOT EXISTS people (
          person_id INTEGER PRIMARY KEY,
          name TEXT,
          hidden INTEGER NOT NULL DEFAULT 0,
          user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        INSERT OR IGNORE INTO people (person_id, name)
          SELECT person_id, MAX(person_name) FROM faces WHERE person_id IS NOT NULL GROUP BY person_id;
      `,
    },
    {
      // Higher priority runs first: new uploads before background rescans.
      version: 5,
      sql: `
        ALTER TABLE jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
        DROP INDEX IF EXISTS idx_jobs_pending;
        CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs(status, priority, run_after);
      `,
    },
    {
      // Recycle Bin: when and by whom a file was deleted. Files stay restorable
      // for 30 days, then the worker removes them for good.
      version: 6,
      sql: `
        ALTER TABLE files ADD COLUMN deleted_at DATETIME;
        ALTER TABLE files ADD COLUMN deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
        UPDATE files SET deleted_at = CURRENT_TIMESTAMP WHERE is_deleted = 1;
        CREATE INDEX IF NOT EXISTS idx_files_trash ON files(is_deleted, deleted_at);
      `,
    },
    {
      // Folders: each belongs to the member who made it, can sit inside
      // another folder, and shows up the same in the Family Stash. Files point
      // at their folder; deleting a folder sends its files to the Recycle Bin
      // and a restored file lands back in My Stash if its folder is gone.
      version: 7,
      sql: `
        CREATE TABLE IF NOT EXISTS folders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_name
          ON folders(owner_id, IFNULL(parent_id, 0), name COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);

        ALTER TABLE files ADD COLUMN folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
        ALTER TABLE upload_sessions ADD COLUMN folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL;
      `,
    },
    {
      // Public share links (opened in a browser through Tailscale Funnel).
      // Only a hash of the link token is kept, the PIN is stored as an scrypt
      // verifier, and the key of the encrypted copies is wrapped with a key
      // derived from the PIN. Times in *_ms are Unix milliseconds.
      version: 8,
      sql: `
        CREATE TABLE IF NOT EXISTS shares (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          token_hash TEXT NOT NULL UNIQUE,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          kind TEXT NOT NULL CHECK(kind IN ('files', 'folder')),
          folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          dir TEXT NOT NULL,
          pin_salt BLOB NOT NULL,
          pin_verifier BLOB NOT NULL,
          wrapped_key BLOB NOT NULL,
          file_count INTEGER NOT NULL DEFAULT 0,
          total_bytes INTEGER NOT NULL DEFAULT 0,
          minutes INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          expires_at_ms INTEGER NOT NULL,
          revoked_at_ms INTEGER,
          revoked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until_ms INTEGER,
          opens INTEGER NOT NULL DEFAULT 0,
          last_opened_ms INTEGER,
          purged INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_shares_creator ON shares(created_by, created_at);
        CREATE INDEX IF NOT EXISTS idx_shares_purge ON shares(purged, expires_at_ms);

        CREATE TABLE IF NOT EXISTS share_files (
          share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
          idx INTEGER NOT NULL,
          file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          mime_type TEXT,
          file_type TEXT,
          size_bytes INTEGER NOT NULL,
          enc_path TEXT NOT NULL,
          nonce_prefix BLOB NOT NULL,
          thumb_path TEXT,
          thumb_size INTEGER,
          thumb_prefix BLOB,
          PRIMARY KEY (share_id, idx)
        );
      `,
    },
    {
      // App sessions: raising session_version signs a user out on all devices.
      version: 9,
      sql: `ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;`,
    },
    {
      // Server settings changed from the app (qBittorrent on/off state, ...),
      // and notifications the app shows with action buttons. audience: 'all',
      // 'admins' or one 'user'. Dismissing is per person; resolving (the thing
      // is over, e.g. the disk was unplugged) hides it for everyone.
      version: 10,
      sql: `
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          audience TEXT NOT NULL CHECK(audience IN ('all', 'admins', 'user')),
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          ref TEXT,
          title TEXT NOT NULL,
          body TEXT,
          actions TEXT NOT NULL DEFAULT '[]',
          progress REAL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          expires_at_ms INTEGER,
          resolved_at_ms INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_ref ON notifications(ref);
        CREATE TABLE IF NOT EXISTS notification_dismissals (
          notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (notification_id, user_id)
        );
      `,
    },
    {
      // Plug-in disks: file checksums (backup verification, import dedupe)
      // and a record of every backup run for the health card.
      version: 11,
      sql: `
        ALTER TABLE files ADD COLUMN sha256 TEXT;
        CREATE INDEX IF NOT EXISTS idx_files_sha ON files(size_bytes, sha256);
        CREATE TABLE IF NOT EXISTS backup_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          disk_id TEXT NOT NULL,
          disk_model TEXT,
          started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          finished_at DATETIME,
          status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running', 'complete', 'nothing_new', 'stopped')),
          reason TEXT,
          files_copied INTEGER NOT NULL DEFAULT 0,
          bytes_copied INTEGER NOT NULL DEFAULT 0,
          disk_free_bytes INTEGER,
          disk_total_bytes INTEGER
        );
      `,
    },
    {
      // Storage tiers are named by role (hot/cold), not by disk type.
      version: 12,
      sql: `
        UPDATE files SET storage_location = 'hot' WHERE storage_location = 'ssd';
        UPDATE files SET storage_location = 'cold' WHERE storage_location = 'hdd';
      `,
    },
  ].concat(extra);

  const applied = db.prepare('SELECT version FROM schema_migrations').all().map(r => r.version);

  for (const migration of migrations) {
    if (!applied.includes(migration.version)) {
      try {
        db.transaction(() => {
          db.exec(migration.sql);
          db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(migration.version);
        })();
      } catch (err) {
        logger.error(`Migration v${migration.version} failed and was rolled back`, { error: err.message });
        throw new Error(`Database migration v${migration.version} failed: ${err.message}`);
      }
      logger.info(`Applied migration v${migration.version}`);
    }
  }
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = { initializeDatabase, getDb, closeDatabase, runMigrations };
