'use strict';

const multer = require('multer');
const fs = require('fs');
const { getStoragePath, getHotBase } = require('../config/storage');
const { generateFilename } = require('../utils/helpers');
const { ValidationError } = require('../utils/errors');

const MAX_FILE_SIZE = parseInt(process.env.MAX_UPLOAD_SIZE_MB || '4096') * 1024 * 1024;
// Keep this much free in hot storage so the database and thumbnails never run out of room.
const RESERVE_BYTES = 1024 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
  'video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm', 'video/x-matroska',
  'audio/mpeg', 'audio/wav', 'audio/flac', 'audio/aac',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv',
  'application/zip', 'application/x-rar-compressed',
  'application/octet-stream',
]);

function isAllowedMime(mimeType) {
  return ALLOWED_MIME_TYPES.has(mimeType) || mimeType.startsWith('image/') || mimeType.startsWith('video/');
}

/** Warn above this share of a drive in use; refuse new data above FULL_RATIO. */
const WARN_RATIO = 0.9;
const FULL_RATIO = 0.95;
const STORAGE_FULL_MESSAGE = 'Server storage is full. Ask the admin to free space.';

/** { totalBytes, freeBytes } of the drive holding `dir`, or null if it can't be read. */
function driveSpace(dir) {
  try {
    const s = fs.statfsSync(dir);
    return { totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

/**
 * True if `bytes` more still fit on the drive holding `dir`: it stays below
 * 95% in use and (in hot storage) keeps RESERVE_BYTES free for the database and
 * thumbnails.
 */
function fitsOn(dir, bytes, reserve = 0) {
  const d = driveSpace(dir);
  if (!d || !Number.isFinite(d.freeBytes)) return true; // can't tell: don't block
  if (d.freeBytes - bytes < reserve) return false;
  if (!(d.totalBytes > 0)) return true;
  return (d.totalBytes - d.freeBytes + bytes) / d.totalBytes < FULL_RATIO;
}

/** True if `bytes` more can be uploaded (uploads land in hot storage). */
function hasRoomFor(bytes) {
  return fitsOn(getHotBase(), bytes, RESERVE_BYTES);
}

const torrentStorage = multer.diskStorage({
  destination(_req, _file, cb) {
    cb(null, getStoragePath('temp', 'hot'));
  },
  filename(_req, file, cb) {
    cb(null, generateFilename(file.originalname));
  },
});

const torrentUpload = multer({
  storage: torrentStorage,
  fileFilter(_req, file, cb) {
    if (file.originalname.endsWith('.torrent') || file.mimetype === 'application/x-bittorrent') {
      cb(null, true);
    } else {
      cb(new ValidationError('Only .torrent files are allowed'));
    }
  },
  limits: { fileSize: 1024 * 1024, files: 1 },
});

module.exports = {
  torrentUpload, isAllowedMime, hasRoomFor, fitsOn, driveSpace, MAX_FILE_SIZE,
  WARN_RATIO, FULL_RATIO, STORAGE_FULL_MESSAGE,
};
