'use strict';

// Nightly hot -> cold move (STORAGE_HOT -> STORAGE_COLD) for files older than
// ARCHIVE_AFTER_DAYS. Off with TIERING_ENABLED=false or a single storage path.
//
// A file only leaves hot storage once its copy in cold storage is proven identical:
//   1. copy to "<name>.part" in cold storage while hashing what is read (SHA-256)
//   2. fsync the copy, rename it into place, fsync the folder
//   3. read the copy back and hash it; compare with the source hash
//   4. update the database (only if the file still exists and hasn't moved)
//   5. delete the hot original
// A mismatch, a read error or full cold storage (95%) leaves the original where it
// is and logs an error. Interrupted runs leave at most a ".part" file, which
// the next run replaces.

const cron = require('node-cron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const File = require('../models/File');
const { getDb } = require('../config/database');
const { getStoragePath, getColdBase, tieringEnabled } = require('../config/storage');
const { fitsOn } = require('../middleware/upload');
const logger = require('../utils/logger');

const ARCHIVE_AFTER_DAYS = parseInt(process.env.ARCHIVE_AFTER_DAYS) || 30;

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function fsyncPath(p, flags = 'r') {
  const fd = await fs.promises.open(p, flags);
  try {
    await fd.sync();
  } finally {
    await fd.close();
  }
}

/**
 * Copies `src` to `dest` and proves the copy: returns the SHA-256 both share.
 * Throws (leaving `src` untouched and no file at `dest`) if anything differs.
 * hooks.afterCopy is a test hook to simulate a bad disk.
 */
async function verifiedCopy(src, dest, hooks = {}) {
  const part = `${dest}.part`;
  const hash = crypto.createHash('sha256');
  const tap = new Transform({
    transform(chunk, _enc, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(fs.createReadStream(src), tap, fs.createWriteStream(part, { flags: 'w' }));
    await fsyncPath(part, 'r+');
    if (hooks.afterCopy) await hooks.afterCopy(part);
    fs.renameSync(part, dest);
    await fsyncPath(path.dirname(dest));
    const expected = hash.digest('hex');
    const actual = await sha256(dest);
    if (actual !== expected) {
      throw new Error(`Checksum mismatch after copy (expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…)`);
    }
    return expected;
  } catch (err) {
    fs.rmSync(part, { force: true });
    fs.rmSync(dest, { force: true });
    throw err;
  }
}

/** Moves one file; returns 'moved', 'skipped' or throws. */
async function archiveFile(file, hooks) {
  if (!fs.existsSync(file.file_path)) {
    logger.warn('Tiering: file missing in hot storage, skipped', { fileId: file.id });
    return 'skipped';
  }
  const size = fs.statSync(file.file_path).size;
  if (!fitsOn(getColdBase(), size)) return 'full';

  const kind = file.file_type === 'photo' ? 'photos' : file.file_type === 'video' ? 'videos' : 'documents';
  const destDir = getStoragePath(kind, 'cold');
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(file.filename));
  if (fs.existsSync(dest)) {
    // An earlier interrupted run may have left a full copy: prove it rather than trust it.
    fs.rmSync(dest, { force: true });
  }

  const digest = await verifiedCopy(file.file_path, dest, hooks);

  // Only switch the record if the file is still the same row at the same place.
  const changed = getDb().prepare(
    "UPDATE files SET file_path = ?, storage_location = 'cold' WHERE id = ? AND file_path = ? AND storage_location = 'hot'",
  ).run(dest, file.id, file.file_path).changes;
  if (!changed) {
    fs.rmSync(dest, { force: true });
    logger.warn('Tiering: file changed while copying; kept in hot storage', { fileId: file.id });
    return 'skipped';
  }
  fs.rmSync(file.file_path, { force: true });
  logger.info('Tiering: moved to cold storage', { fileId: file.id, sha256: digest.slice(0, 16) });
  return 'moved';
}

async function runTieringJob(hooks = {}) {
  if (!tieringEnabled() && !hooks.force) return { moved: 0, errors: 0, full: false };
  logger.info('Starting storage tiering job');
  let moved = 0;
  let errors = 0;
  let full = false;
  const files = File.findOlderThan(ARCHIVE_AFTER_DAYS, 'hot');
  for (const file of files) {
    try {
      const result = await archiveFile(file, hooks);
      if (result === 'moved') moved++;
      if (result === 'full') {
        full = true;
        logger.warn('Tiering stopped: cold storage is 95% full', { remaining: files.length - moved });
        break;
      }
    } catch (err) {
      errors++;
      logger.error('Tiering: copy not verified; original kept in hot storage', { fileId: file.id, error: err.message });
    }
  }
  logger.info('Storage tiering complete', { moved, errors, checked: files.length, coldFull: full });
  return { moved, errors, full };
}

function startStorageTieringJob() {
  if (!tieringEnabled()) {
    logger.info('Tiering off (TIERING_ENABLED=false, or one storage path)');
    return;
  }
  cron.schedule('0 3 * * *', () => runTieringJob().catch((err) => {
    logger.error('Storage tiering job failed', { error: err.message });
  }), { timezone: process.env.TZ || 'UTC' });
  logger.info('Storage tiering job scheduled (daily at 3 AM)');
}

module.exports = { startStorageTieringJob, runTieringJob, verifiedCopy, sha256 };
