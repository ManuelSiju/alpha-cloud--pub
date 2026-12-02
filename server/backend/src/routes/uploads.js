'use strict';

// Resumable uploads using the tus 1.0 protocol (https://tus.io), core plus the
// "creation" and "termination" extensions. The app sends a file in pieces; if
// the connection drops or the app is closed, it asks how much arrived (HEAD)
// and continues from there instead of starting again.
//
//   POST   /uploads        create (Upload-Length, Upload-Metadata) -> 201 Location
//   HEAD   /uploads/:id    how many bytes the server has (Upload-Offset)
//   PATCH  /uploads/:id    append bytes at Upload-Offset
//   DELETE /uploads/:id    cancel and delete the partial file
//
// When the last byte arrives the file is registered exactly like a normal
// upload (files table, background thumbnail job, activity log) and its id is
// returned in X-File-Id.

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mime = require('mime-types');
const { tailscaleAuth, logActivity } = require('../middleware/auth');
const { isAllowedMime, hasRoomFor, MAX_FILE_SIZE, STORAGE_FULL_MESSAGE } = require('../middleware/upload');
const { getStoragePath } = require('../config/storage');
const { getDb } = require('../config/database');
const { classifyFileType, generateFilename } = require('../utils/helpers');
const File = require('../models/File');
const Folder = require('../models/Folder');
const jobQueue = require('../services/jobQueue');
const logger = require('../utils/logger');

const router = express.Router();
const TUS_VERSION = '1.0.0';
const UPLOAD_KEY = /^[A-Za-z0-9_-]{8,100}$/;
const STALE_DAYS = 7;

// Only one PATCH may write to a session at a time.
const writing = new Set();

router.use((req, res, next) => {
  res.set('Tus-Resumable', TUS_VERSION);
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.set({
      'Tus-Version': TUS_VERSION,
      'Tus-Extension': 'creation,termination',
      'Tus-Max-Size': String(MAX_FILE_SIZE),
    });
    return res.status(204).end();
  }
  const version = req.get('Tus-Resumable');
  if (version && version !== TUS_VERSION) {
    res.set('Tus-Version', TUS_VERSION);
    return res.status(412).json({ error: 'Unsupported tus version' });
  }
  next();
});

router.use(tailscaleAuth);

/** "filename dGVzdC5qcGc=,filetype aW1hZ2UvanBlZw==" -> { filename: 'test.jpg', ... } */
function parseMetadata(header) {
  const out = {};
  for (const pair of String(header || '').split(',')) {
    const [key, value] = pair.trim().split(' ');
    if (key) out[key] = value ? Buffer.from(value, 'base64').toString('utf8') : '';
  }
  return out;
}

function sessionFor(req) {
  const row = getDb().prepare('SELECT * FROM upload_sessions WHERE id = ?').get(req.params.id);
  return row && row.user_id === req.user.id ? row : null;
}

/** Bytes actually on disk: the source of truth if the server stopped mid-write. */
function offsetOf(session) {
  if (session.file_id) return session.size_bytes;
  try {
    return fs.statSync(session.temp_path).size;
  } catch {
    return 0;
  }
}

function location(req, id) {
  return `${req.baseUrl}/${id}`;
}

function sendError(res, status, error) {
  return res.status(status).json({ error });
}

router.post('/', (req, res, next) => {
  try {
    const length = Number(req.get('Upload-Length'));
    if (!Number.isSafeInteger(length) || length < 0) return sendError(res, 400, 'Upload-Length is required');
    if (length > MAX_FILE_SIZE) {
      return res.status(413).json({
        error: `File is larger than the ${Math.round(MAX_FILE_SIZE / 1024 / 1024)} MB limit`,
        code: 'LIMIT_FILE_SIZE',
      });
    }

    const meta = parseMetadata(req.get('Upload-Metadata'));
    const filename = (meta.filename || '').trim().slice(0, 255);
    if (!filename) return sendError(res, 400, 'filename metadata is required');
    const mimeType = meta.filetype || mime.lookup(filename) || 'application/octet-stream';
    if (!isAllowedMime(mimeType)) return sendError(res, 400, `File type not allowed: ${mimeType}`);
    const uploadKey = UPLOAD_KEY.test(meta.uploadKey || '') ? meta.uploadKey : null;
    // Optional: upload straight into one of your own folders.
    let folderId = null;
    if (meta.folderId) {
      const folder = Folder.findById(Number(meta.folderId));
      if (!folder || folder.owner_id !== req.user.id) return sendError(res, 400, 'That folder no longer exists');
      folderId = folder.id;
    }

    const db = getDb();
    if (uploadKey) {
      // Same file again (the app retried): continue the existing upload.
      const existing = db.prepare('SELECT id FROM upload_sessions WHERE user_id = ? AND upload_key = ?')
        .get(req.user.id, uploadKey);
      if (existing) return res.status(201).set('Location', location(req, existing.id)).end();

      // Finished long ago and the session was cleaned up: report it as complete.
      const file = File.findByUploadKey(req.user.id, uploadKey);
      if (file) {
        const id = crypto.randomBytes(16).toString('hex');
        db.prepare(`INSERT INTO upload_sessions (id, user_id, upload_key, filename, mime_type, size_bytes, file_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, req.user.id, uploadKey, filename, mimeType, file.size_bytes, file.id);
        return res.status(201).set('Location', location(req, id)).end();
      }
    }

    if (!hasRoomFor(length)) {
      return res.status(507).json({ error: STORAGE_FULL_MESSAGE, code: 'INSUFFICIENT_STORAGE' });
    }

    const id = crypto.randomBytes(16).toString('hex');
    const tempPath = path.join(getStoragePath('temp', 'hot'), `${id}.part`);
    fs.writeFileSync(tempPath, '');
    db.prepare(`INSERT INTO upload_sessions (id, user_id, upload_key, filename, mime_type, size_bytes, temp_path, folder_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.user.id, uploadKey, filename, mimeType, length, tempPath, folderId);

    // An empty file is complete as soon as it exists.
    if (length === 0) {
      const fileId = finalize(req, getDb().prepare('SELECT * FROM upload_sessions WHERE id = ?').get(id));
      res.set('X-File-Id', String(fileId));
    }
    res.status(201).set('Location', location(req, id)).end();
  } catch (err) { next(err); }
});

router.head('/:id', (req, res) => {
  const session = sessionFor(req);
  if (!session) return res.status(404).end();
  res.set({
    'Upload-Offset': String(offsetOf(session)),
    'Upload-Length': String(session.size_bytes),
  });
  if (session.file_id) res.set('X-File-Id', String(session.file_id));
  res.status(200).end();
});

router.patch('/:id', (req, res, next) => {
  const session = sessionFor(req);
  if (!session) return sendError(res, 404, 'Upload not found');
  if (req.get('Content-Type') !== 'application/offset+octet-stream') {
    return sendError(res, 415, 'Content-Type must be application/offset+octet-stream');
  }
  const current = offsetOf(session);
  const claimed = Number(req.get('Upload-Offset'));
  if (claimed !== current) {
    res.set('Upload-Offset', String(current));
    return sendError(res, 409, `Upload-Offset must be ${current}`);
  }
  if (session.file_id) {
    res.set({ 'Upload-Offset': String(current), 'X-File-Id': String(session.file_id) });
    return res.status(204).end();
  }
  if (writing.has(session.id)) return sendError(res, 409, 'This upload is already being written');

  writing.add(session.id);
  const remaining = session.size_bytes - current;
  let received = 0;
  let tooLong = false;
  let aborted = false;
  const out = fs.createWriteStream(session.temp_path, { flags: 'a' });
  const release = () => writing.delete(session.id);

  // Written by hand rather than with pipe(): bytes past Upload-Length are
  // dropped exactly, and a cut-off connection still closes the file cleanly.
  req.on('data', (chunk) => {
    if (tooLong) return;
    const room = remaining - received;
    received += chunk.length;
    if (chunk.length > room) {
      tooLong = true;
      if (room > 0) out.write(chunk.subarray(0, room));
      out.end();
      req.resume(); // drain the rest without storing it
      return;
    }
    if (!out.write(chunk)) {
      req.pause();
      out.once('drain', () => req.resume());
    }
  });
  req.on('end', () => {
    if (!tooLong) out.end();
  });
  // Connection dropped: keep what was written; the app resumes from there.
  req.on('close', () => {
    if (!req.complete) {
      aborted = true;
      out.end();
    }
  });

  out.on('error', (err) => {
    release();
    logger.warn('Upload write failed', { id: session.id, error: err.message });
    if (!res.headersSent) next(err);
  });

  out.on('finish', () => {
    if (aborted) {
      release();
      return;
    }
    try {
      if (tooLong) {
        res.set('Upload-Offset', String(offsetOf(session)));
        return sendError(res, 413, 'More data than Upload-Length');
      }
      const offset = offsetOf(session);
      getDb().prepare('UPDATE upload_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(session.id);
      res.set('Upload-Offset', String(offset));
      if (offset === session.size_bytes) {
        res.set('X-File-Id', String(finalize(req, session)));
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    } finally {
      release();
    }
  });
});

router.delete('/:id', (req, res) => {
  const session = sessionFor(req);
  if (!session) return res.status(404).end();
  if (session.temp_path && !session.file_id) fs.rm(session.temp_path, { force: true }, () => {});
  getDb().prepare('DELETE FROM upload_sessions WHERE id = ?').run(session.id);
  res.status(204).end();
});

/** Moves the finished temp file into storage and registers it. Returns the file id. */
function finalize(req, session) {
  const db = getDb();
  if (session.upload_key) {
    const existing = File.findByUploadKey(session.user_id, session.upload_key);
    if (existing) {
      fs.rm(session.temp_path, { force: true }, () => {});
      db.prepare('UPDATE upload_sessions SET file_id = ?, temp_path = NULL WHERE id = ?').run(existing.id, session.id);
      return existing.id;
    }
  }

  const fileType = classifyFileType(session.mime_type);
  const dir = getStoragePath(fileType === 'photo' ? 'photos' : fileType === 'video' ? 'videos' : 'documents', 'hot');
  const finalPath = path.join(dir, generateFilename(session.filename));
  try {
    fs.renameSync(session.temp_path, finalPath);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(session.temp_path, finalPath);
    fs.rmSync(session.temp_path, { force: true });
  }

  let record;
  try {
    record = db.transaction(() => {
    // The folder may have been deleted while the file was on its way up
    // (folder_id is then NULL already): it lands at the top of My Stash.
    const folderId = session.folder_id && Folder.findById(session.folder_id) ? session.folder_id : null;
    const created = File.create({
      filename: path.basename(finalPath),
      originalName: session.filename,
      filePath: finalPath,
      fileType,
      mimeType: session.mime_type,
      sizeBytes: session.size_bytes,
      uploadedBy: session.user_id,
      storageLocation: 'hot',
      metadata: {},
      uploadKey: session.upload_key,
      folderId,
    });
    if (folderId) Folder.touch(folderId);
    db.prepare('UPDATE upload_sessions SET file_id = ?, temp_path = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(created.id, session.id);
    return created;
    })();
  } catch (err) {
    // Put the bytes back so the upload can be finished again instead of lost.
    try { fs.renameSync(finalPath, session.temp_path); } catch { /* keep finalPath */ }
    throw err;
  }

  if (fileType === 'photo' || fileType === 'video') {
    jobQueue.enqueue('process_file', { fileId: record.id });
  }
  logActivity(session.user_id, 'upload', 'file', record.id, req, {
    originalName: record.original_name,
    sizeBytes: record.size_bytes,
    fileType: record.file_type,
  });
  return record.id;
}

/** Deletes unfinished uploads untouched for a week, and old finished sessions. */
function pruneStaleUploads(days = STALE_DAYS) {
  const db = getDb();
  const stale = db.prepare(`SELECT id, temp_path FROM upload_sessions
    WHERE updated_at < datetime('now', ?)`).all(`-${parseInt(days, 10)} days`);
  for (const s of stale) {
    if (s.temp_path) fs.rm(s.temp_path, { force: true }, () => {});
    db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(s.id);
  }
  return stale.length;
}

module.exports = router;
module.exports.pruneStaleUploads = pruneStaleUploads;
module.exports.parseMetadata = parseMetadata;
