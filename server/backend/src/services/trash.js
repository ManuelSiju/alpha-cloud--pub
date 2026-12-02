'use strict';

const fs = require('fs');
const path = require('path');
const File = require('../models/File');
const { getDb } = require('../config/database');
const { getStoragePath } = require('../config/storage');
const { toIsoUtc } = require('../utils/helpers');
const logger = require('../utils/logger');

// Recycle Bin: deleting moves a file here; it can be restored for
// KEEP_DAYS, then the worker deletes it (file, thumbnail, face data) for good.

const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function removeQuietly(p) {
  if (p) fs.rm(p, { force: true }, () => {});
}

/** Deletes a file from disk and database. Returns true if it was removed. */
function purgeFile(file) {
  const db = getDb();
  const faceIds = db.prepare('SELECT id FROM faces WHERE file_id = ?').all(file.id).map((r) => r.id);
  File.purge(file.id); // faces rows go too (ON DELETE CASCADE)
  removeQuietly(file.file_path);
  removeQuietly(file.thumbnail_path);
  const faceDir = path.join(getStoragePath('thumbnails', 'hot'), 'faces');
  faceIds.forEach((id) => removeQuietly(path.join(faceDir, `face_${id}.jpg`)));
  return true;
}

/** Called by the worker: empties bin entries older than KEEP_DAYS. */
function purgeExpired(days = KEEP_DAYS) {
  const expired = File.findExpiredTrash(days);
  expired.forEach(purgeFile);
  if (expired.length) logger.info('Recycle Bin: removed expired files', { count: expired.length });
  return expired.length;
}

function formatTrashItem(row) {
  const deletedAt = toIsoUtc(row.deleted_at);
  const expiresAt = deletedAt ? new Date(Date.parse(deletedAt) + KEEP_DAYS * DAY_MS).toISOString() : null;
  return {
    ...File.format(row),
    deletedAt,
    deletedByName: row.deleted_by_name || null,
    expiresAt,
    daysLeft: expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY_MS)) : KEEP_DAYS,
  };
}

module.exports = { KEEP_DAYS, purgeFile, purgeExpired, formatTrashItem };
