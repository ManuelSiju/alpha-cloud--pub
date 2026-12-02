'use strict';

// Public share links: who may make them, what goes in them, and cleanup.
//
// - Members link their own uploads and folders. Admins can link anything
//   (that's how Family Stash items get shared).
// - A link lasts 15, 30, 60 or 120 minutes, never longer.
// - The owner of a link or an admin can withdraw it at any time; the public
//   side checks the database on every request, so it stops at once.
// - Each link gets its own encrypted copy of the files, removed as soon as
//   the link expires or is withdrawn.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../config/database');
const { getStoragePath } = require('../config/storage');
const { hasRoomFor, STORAGE_FULL_MESSAGE } = require('../middleware/upload');
const { AppError, ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');
const { toIsoUtc } = require('../utils/helpers');
const Folder = require('../models/Folder');
const shareCrypto = require('./shareCrypto');
const logger = require('../utils/logger');

const DURATIONS = [15, 30, 60, 120];
const MAX_FILES = 200;
const MAX_ACTIVE_PER_USER = 20;
const maxBytes = () => (parseInt(process.env.SHARE_MAX_MB, 10) || 4096) * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
/** Binds the wrapped key to this one link. */
const aadFor = (tokenHash) => Buffer.from(`alpha-cloud share ${tokenHash}`);

/**
 * Base address of the public side, e.g. https://server.tailnet.ts.net:10000.
 * null (sharing off) until make funnel set it and, in production, SHARE_SECRET exists.
 */
function publicBaseUrl() {
  if (process.env.NODE_ENV === 'production' && !shareCrypto.hasSecret()) return null;
  const url = (process.env.PUBLIC_SHARE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+$/.test(url) ? url : null;
}

function statusOf(row, now = Date.now()) {
  if (row.revoked_at_ms) return 'withdrawn';
  if (row.expires_at_ms <= now) return 'expired';
  return 'active';
}

function format(row, now = Date.now()) {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    folderId: row.folder_id ?? null,
    fileCount: row.file_count,
    totalBytes: row.total_bytes,
    minutes: row.minutes,
    createdBy: row.created_by,
    createdByName: row.creator_name ?? null,
    createdAt: toIsoUtc(row.created_at),
    expiresAt: new Date(row.expires_at_ms).toISOString(),
    withdrawnAt: row.revoked_at_ms ? new Date(row.revoked_at_ms).toISOString() : null,
    withdrawnByName: row.revoker_name ?? null,
    opens: row.opens,
    status: statusOf(row, now),
  };
}

const SELECT = `SELECT s.*, c.name AS creator_name, r.name AS revoker_name FROM shares s
  LEFT JOIN users c ON c.id = s.created_by LEFT JOIN users r ON r.id = s.revoked_by`;

function findById(id) {
  return getDb().prepare(`${SELECT} WHERE s.id = ?`).get(id) || null;
}

function findByToken(token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  return getDb().prepare(`${SELECT} WHERE s.token_hash = ?`).get(hashToken(token)) || null;
}

const canAccess = (user, row) => user.role === 'admin' || row.created_by === user.id;

/** Files (not deleted) of a folder and its subfolders, named by their place in it. */
function folderFiles(folder) {
  const db = getDb();
  const ids = Folder.subtreeIds(folder.id);
  const names = new Map([[folder.id, '']]);
  for (const id of ids.slice(1)) {
    const p = Folder.path(id);
    const from = p.findIndex((x) => x.id === folder.id);
    names.set(id, p.slice(from + 1).map((x) => x.name).join(' / '));
  }
  const marks = ids.map(() => '?').join(', ');
  return db.prepare(`SELECT * FROM files WHERE is_deleted = 0 AND folder_id IN (${marks})
    ORDER BY uploaded_at DESC, id DESC`).all(...ids).map((f) => ({
    ...f,
    share_name: names.get(f.folder_id) ? `${names.get(f.folder_id)} / ${f.original_name}` : f.original_name,
  }));
}

// One link is being encrypted at a time, so a big share can't starve the server.
let chain = Promise.resolve();
function oneAtATime(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

/**
 * Makes a link. input: { fileIds } or { folderId }, plus minutes.
 * Returns { share, url, pin }. The PIN is never stored and can't be shown again.
 */
async function createShare(user, input = {}) {
  const base = publicBaseUrl();
  if (!base) {
    throw new AppError(
      shareCrypto.hasSecret() || process.env.NODE_ENV !== 'production'
        ? 'Public links are not set up on the server yet (admin: run make funnel).'
        : 'Public links need SHARE_SECRET on the server (admin: run make env, then make restart).',
      503, 'SHARING_OFF');
  }
  const minutes = Number(input.minutes);
  if (!DURATIONS.includes(minutes)) throw new ValidationError('A link can last 15, 30, 60 or 120 minutes');

  const db = getDb();
  const isAdmin = user.role === 'admin';
  let files;
  let kind;
  let title;
  let folderId = null;

  if (input.folderId !== undefined && input.folderId !== null) {
    const folder = Folder.findById(Number(input.folderId));
    if (!folder) throw new NotFoundError('Folder');
    if (!isAdmin && folder.owner_id !== user.id) throw new ForbiddenError('You can only share your own folders');
    files = folderFiles(folder);
    kind = 'folder';
    title = folder.name;
    folderId = folder.id;
  } else {
    const ids = Array.isArray(input.fileIds) ? [...new Set(input.fileIds.map(Number))] : [];
    if (!ids.length) throw new ValidationError('Choose what to share');
    if (ids.length > MAX_FILES) throw new ValidationError(`A link can hold up to ${MAX_FILES} files`);
    if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new ValidationError('Invalid file id');
    const find = db.prepare('SELECT * FROM files WHERE id = ? AND is_deleted = 0');
    files = ids.map((id) => {
      const f = find.get(id);
      if (!f) throw new NotFoundError('File');
      if (!isAdmin && f.uploaded_by !== user.id) throw new ForbiddenError('You can only share files you uploaded');
      return { ...f, share_name: f.original_name };
    });
    kind = 'files';
    title = files.length === 1 ? files[0].original_name : `${files.length} files`;
  }

  if (!files.length) throw new ValidationError('There is nothing to share: the folder is empty');
  if (files.length > MAX_FILES) throw new ValidationError(`A link can hold up to ${MAX_FILES} files`);
  const total = files.reduce((n, f) => n + (f.size_bytes || 0), 0);
  if (total > maxBytes()) {
    throw new ValidationError(`A link can hold up to ${Math.round(maxBytes() / 1024 / 1024 / 1024)} GB`);
  }
  const active = db.prepare('SELECT COUNT(*) AS n FROM shares WHERE created_by = ? AND revoked_at_ms IS NULL AND expires_at_ms > ?')
    .get(user.id, Date.now()).n;
  if (active >= MAX_ACTIVE_PER_USER) {
    throw new ValidationError(`You have ${active} active links. Withdraw some first (Menu → Shared links).`);
  }
  if (!hasRoomFor(total * 1.01)) {
    throw new AppError(STORAGE_FULL_MESSAGE, 507, 'INSUFFICIENT_STORAGE');
  }
  for (const f of files) {
    if (!fs.existsSync(f.file_path)) throw new NotFoundError(`"${f.original_name}" on disk`);
  }

  return oneAtATime(async () => {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const secrets = await shareCrypto.newLinkSecrets(aadFor(tokenHash));
    const dir = path.join(getStoragePath('shares', 'hot'), crypto.randomBytes(12).toString('hex'));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const rows = [];
    try {
      for (const [idx, f] of files.entries()) {
        const encPath = path.join(dir, `${idx}.bin`);
        const prefix = await shareCrypto.encryptFile(f.file_path, encPath, secrets.dataKey);
        let thumb = null;
        if (f.thumbnail_path && fs.existsSync(f.thumbnail_path)) {
          const thumbPath = path.join(dir, `${idx}.t.bin`);
          thumb = {
            path: thumbPath,
            size: fs.statSync(f.thumbnail_path).size,
            prefix: await shareCrypto.encryptFile(f.thumbnail_path, thumbPath, secrets.dataKey),
          };
        }
        rows.push({ idx, f, encPath, prefix, size: fs.statSync(f.file_path).size, thumb });
      }
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    } finally {
      secrets.dataKey.fill(0);
    }

    // The clock starts once the link actually works.
    const expiresAt = Date.now() + minutes * 60_000;
    const id = db.transaction(() => {
      const shareId = db.prepare(`INSERT INTO shares (token_hash, created_by, kind, folder_id, title, dir,
          pin_salt, pin_verifier, wrapped_key, file_count, total_bytes, minutes, expires_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        tokenHash, user.id, kind, folderId, title.slice(0, 200), dir,
        secrets.salt, secrets.verifier, secrets.wrappedKey, rows.length, total, minutes, expiresAt,
      ).lastInsertRowid;
      const add = db.prepare(`INSERT INTO share_files (share_id, idx, file_id, name, mime_type, file_type, size_bytes,
          enc_path, nonce_prefix, thumb_path, thumb_size, thumb_prefix) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const r of rows) {
        add.run(shareId, r.idx, r.f.id, r.f.share_name.slice(0, 255), r.f.mime_type, r.f.file_type, r.size,
          r.encPath, r.prefix, r.thumb?.path ?? null, r.thumb?.size ?? null, r.thumb?.prefix ?? null);
      }
      return shareId;
    })();

    return { share: format(findById(id)), url: `${base}/s/${token}`, pin: secrets.pin };
  });
}

function removeCopies(row) {
  if (row.dir && row.dir.startsWith(getStoragePath('shares', 'hot') + path.sep)) {
    fs.rm(row.dir, { recursive: true, force: true }, () => {});
  }
  getDb().prepare('UPDATE shares SET purged = 1 WHERE id = ?').run(row.id);
}

/** Withdraws a link at once. Owner or admin. Withdrawing twice is fine. */
function revokeShare(user, id) {
  const row = findById(id);
  if (!row) throw new NotFoundError('Link');
  if (!canAccess(user, row)) throw new ForbiddenError('Only the person who made this link or an admin can withdraw it');
  if (!row.revoked_at_ms) {
    getDb().prepare('UPDATE shares SET revoked_at_ms = ?, revoked_by = ? WHERE id = ? AND revoked_at_ms IS NULL')
      .run(Date.now(), user.id, row.id);
  }
  removeCopies(row);
  return format(findById(row.id));
}

/** Your links (admins: everyone's with scope 'all'), active ones first. */
function listShares(user, { scope = 'mine', limit = 100 } = {}) {
  const all = scope === 'all' && user.role === 'admin';
  const now = Date.now();
  const rows = getDb().prepare(`${SELECT} ${all ? '' : 'WHERE s.created_by = ?'}
    ORDER BY (s.revoked_at_ms IS NULL AND s.expires_at_ms > ?) DESC, s.created_at DESC, s.id DESC LIMIT ?`)
    .all(...(all ? [] : [user.id]), now, Math.min(limit, 500));
  return rows.map((r) => format(r, now));
}

/** Deletes encrypted copies of links that ended; forgets link rows after 180 days. */
function purgeEnded(now = Date.now()) {
  const db = getDb();
  const ended = db.prepare('SELECT id, dir FROM shares WHERE purged = 0 AND (expires_at_ms <= ? OR revoked_at_ms IS NOT NULL)').all(now);
  ended.forEach(removeCopies);
  db.prepare("DELETE FROM shares WHERE created_at < datetime('now', '-180 days')").run();
  if (ended.length) logger.info('Removed ended share links', { count: ended.length });
  return ended.length;
}

function startShareCleanup() {
  purgeEnded();
  setInterval(() => {
    try { purgeEnded(); } catch (err) { logger.warn('Share cleanup failed', { error: err.message }); }
  }, 5 * 60_000).unref();
}

module.exports = {
  DURATIONS,
  MAX_FILES,
  hashToken,
  aadFor,
  statusOf,
  format,
  findById,
  findByToken,
  createShare,
  revokeShare,
  listShares,
  purgeEnded,
  startShareCleanup,
  publicBaseUrl,
};
