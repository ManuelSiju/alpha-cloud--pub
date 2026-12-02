'use strict';

const path = require('path');
const fs = require('fs');
const File = require('../models/File');
const { logActivity } = require('../middleware/auth');
const { paginate } = require('../utils/helpers');
const { NotFoundError, ForbiddenError, ValidationError } = require('../utils/errors');
const { getDb } = require('../config/database');
const trash = require('../services/trash');
const { fileHeaders } = require('../middleware/security');
const Folder = require('../models/Folder');

const FILE_TYPES = ['photo', 'video', 'document', 'audio'];
const MOVE_MAX = 500;
const SAFE_PREVIEW = /^image\/(jpeg|png|gif|webp|avif)$/i;

/** folder=root: only files that aren't in a folder (the top of a stash). */
const folderFilter = (req) => (req.query.folder === 'root' ? null : undefined);


function list(req, res, next) {
  try {
    const { limit = 50, page = 1 } = req.query;
    const { offset } = paginate(page, limit);
    const isAdmin = req.user.role === 'admin';
    // type accepts one type or a comma list, e.g. type=photo,video
    const types = String(req.query.type || '').split(',').map((t) => t.trim()).filter(Boolean);
    if (types.some((t) => !FILE_TYPES.includes(t))) throw new ValidationError('Invalid type');
    const type = types.length ? types : null;

    const folderId = folderFilter(req);

    const files = File.findAll({
      fileType: type,
      uploadedBy: isAdmin ? null : req.user.id,
      folderId,
      limit: parseInt(limit),
      offset,
    }).map(File.format);

    const total = File.countAll({
      fileType: type,
      uploadedBy: isAdmin ? null : req.user.id,
      folderId,
    });

    res.json({ files, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { next(err); }
}

function get(req, res, next) {
  try {
    const file = File.findById(parseInt(req.params.id));
    if (!file) throw new NotFoundError('File');
    res.json({ file: File.format(file) });
  } catch (err) { next(err); }
}

function download(req, res, next) {
  try {
    const file = File.findById(parseInt(req.params.id));
    if (!file) throw new NotFoundError('File');
    // Viewing is open to every family member (the Family tab is shared).
    // Deleting stays limited to the owner or an admin.
    if (!fs.existsSync(file.file_path)) throw new NotFoundError('File on disk');

    logActivity(req.user.id, 'download', 'file', file.id, req, fileLogMeta(file));
    fileHeaders(res, file.mime_type, file.original_name, { download: true });
    res.sendFile(path.resolve(file.file_path), { headers: { 'Content-Type': 'application/octet-stream' } });
  } catch (err) { next(err); }
}

function stream(req, res, next) {
  try {
    const file = File.findById(parseInt(req.params.id));
    if (!file) throw new NotFoundError('File');
    // Viewing is open to every family member (the Family tab is shared).
    // Deleting stays limited to the owner or an admin.
    if (!fs.existsSync(file.file_path)) throw new NotFoundError('File on disk');

    const stat = fs.statSync(file.file_path);
    const fileSize = stat.size;
    const range = req.headers.range;
    // Media plays inline; anything else (HTML, SVG, ...) is only ever a download.
    fileHeaders(res, file.mime_type || 'video/mp4', file.original_name);
    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const match = range.match(/^bytes=(\d+)-(\d*)$/);
      if (!match) { res.status(416).end(); return; }
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
      if (start > end || start >= fileSize) { res.status(416).end(); return; }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(file.file_path, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': fileSize });
      fs.createReadStream(file.file_path).pipe(res);
    }
  } catch (err) { next(err); }
}

// Small JPEG preview for grids. Falls back to the original for photos
// uploaded before thumbnails existed.
function thumbnail(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    // Files in the Recycle Bin keep their preview for whoever may restore them.
    let file = File.findById(id);
    if (!file) {
      const deleted = File.findDeletedById(id);
      if (deleted && canManage(req, deleted)) file = deleted;
    }
    if (!file) throw new NotFoundError('File');
    if (file.thumbnail_path && fs.existsSync(file.thumbnail_path)) {
      res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
      fileHeaders(res, 'image/jpeg', 'thumbnail.jpg');
      res.sendFile(path.resolve(file.thumbnail_path), { headers: { 'Content-Type': 'image/jpeg' } });
      return;
    }
    // Photos without a thumbnail yet: the original, but only real raster
    // images (never SVG, which can carry scripts).
    if (file.file_type === 'photo' && SAFE_PREVIEW.test(file.mime_type || '') && fs.existsSync(file.file_path)) {
      res.setHeader('Cache-Control', 'private, max-age=86400');
      fileHeaders(res, file.mime_type, file.original_name);
      res.sendFile(path.resolve(file.file_path), { headers: { 'Content-Type': file.mime_type } });
      return;
    }
    throw new NotFoundError('Thumbnail');
  } catch (err) { next(err); }
}

function recent(req, res, next) {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const isAdmin = req.user.role === 'admin';
    const files = File.findRecent(limit, isAdmin ? null : req.user.id).map(File.format);
    res.json({ files, total: files.length });
  } catch (err) { next(err); }
}

function familyStash(req, res, next) {
  try {
    const { limit = 50, page = 1 } = req.query;
    const { offset } = paginate(page, limit);
    const uploadedBy = parseInt(req.query.uploadedBy, 10) || null;
    const folderId = folderFilter(req);
    const files = File.findAll({ uploadedBy, folderId, limit: parseInt(limit), offset }).map(File.format);
    const total = File.countAll({ uploadedBy, folderId });
    res.json({ files, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { next(err); }
}

const SEARCH_SORTS = {
  date: 'f.uploaded_at DESC',
  name: 'f.original_name COLLATE NOCASE ASC',
  size: 'f.size_bytes DESC',
};
/** ISO time (or YYYY-MM-DD) -> SQLite UTC text, or null if invalid. */
function toSqliteTime(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString().replace('T', ' ').slice(0, 19);
}

// Search across the family's files (everyone can already see them in the
// Family tab). owner=me narrows to the caller's own uploads.
// q matches the file name, the uploader's name, the folder's name, or a named
// face in the photo.
// from/to are exact times (the app sends the start of the user's local day),
// so "Today" means today where the user is, not in UTC.
function search(req, res, next) {
  try {
    const { q, type, owner, from, to } = req.query;
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const sort = SEARCH_SORTS[req.query.sort] ? req.query.sort : 'date';
    const conditions = ['f.is_deleted = 0'];
    const params = [];

    if (typeof q === 'string' && q.trim()) {
      const like = `%${q.trim().replace(/[%_\\]/g, '\\$&')}%`;
      conditions.push(`(f.original_name LIKE ? ESCAPE '\\'
        OR u.name LIKE ? ESCAPE '\\'
        OR f.folder_id IN (SELECT id FROM folders WHERE name LIKE ? ESCAPE '\\')
        OR f.id IN (SELECT fa.file_id FROM faces fa JOIN people p ON p.person_id = fa.person_id
                    WHERE p.name LIKE ? ESCAPE '\\' AND p.hidden = 0))`);
      params.push(like, like, like, like);
    }
    if (type) {
      if (!FILE_TYPES.includes(type)) throw new ValidationError('Invalid type');
      conditions.push('f.file_type = ?'); params.push(type);
    }
    if (owner === 'me') { conditions.push('f.uploaded_by = ?'); params.push(req.user.id); }
    if (from) {
      const t = toSqliteTime(from);
      if (!t) throw new ValidationError('from must be a date or time');
      conditions.push('f.uploaded_at >= ?'); params.push(t);
    }
    if (to) {
      const t = toSqliteTime(to);
      if (!t) throw new ValidationError('to must be a date or time');
      conditions.push('f.uploaded_at <= ?'); params.push(t);
    }

    const where = conditions.join(' AND ');
    const db = getDb();
    const total = db.prepare(
      `SELECT COUNT(*) as count FROM files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE ${where}`
    ).get(...params).count;
    const files = db.prepare(`
      SELECT f.*, u.name as uploader_name
      FROM files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE ${where}
      ORDER BY ${SEARCH_SORTS[sort]}
      LIMIT ? OFFSET ?
    `).all(...params, limit, (page - 1) * limit).map(File.format);

    res.json({ files, total, page, limit });
  } catch (err) { next(err); }
}

// Signed download links for "Share" (open in a browser on the tailnet without
// an app session). One per file, valid 7 days.
function downloadLinks(req, res, next) {
  try {
    const ids = Array.isArray(req.body?.fileIds) ? [...new Set(req.body.fileIds.map(Number))] : [];
    if (!ids.length || ids.length > 100) throw new ValidationError('fileIds must list 1 to 100 files');
    // A path below /api/v1: the app adds the server address it already uses.
    const links = ids.map((id) => {
      if (!Number.isSafeInteger(id) || !File.findById(id)) throw new NotFoundError('File');
      const { sig, exp } = require('../services/session').signDownload(id);
      return { id, path: `/files/${id}/download?exp=${exp}&sig=${sig}` };
    });
    res.json({ links });
  } catch (err) { next(err); }
}

// Moves your own files into one of your folders, or (folderId null) back to
// the top of My Stash. All or nothing.
function move(req, res, next) {
  try {
    const { fileIds, folderId = null } = req.body || {};
    if (!Array.isArray(fileIds) || !fileIds.length) throw new ValidationError('fileIds must be a non-empty list');
    if (fileIds.length > MOVE_MAX) throw new ValidationError(`Move up to ${MOVE_MAX} files at a time`);
    const ids = [...new Set(fileIds.map(Number))];
    if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new ValidationError('Invalid file id');

    let folder = null;
    if (folderId !== null) {
      folder = Folder.findById(Number(folderId));
      if (!folder) throw new NotFoundError('Folder');
      if (folder.owner_id !== req.user.id) throw new ForbiddenError('You can only move files into your own folders');
    }

    const moved = getDb().transaction(() => {
      for (const id of ids) {
        const file = File.findById(id);
        if (!file) throw new NotFoundError('File');
        if (file.uploaded_by !== req.user.id) throw new ForbiddenError('You can only move files you uploaded');
      }
      const count = File.moveToFolder(ids, folder ? folder.id : null);
      if (folder) Folder.touch(folder.id);
      return count;
    })();

    logActivity(req.user.id, 'move', 'folder', folder ? folder.id : null, req, {
      count: moved,
      folderName: folder ? folder.name : null,
    });
    res.json({ moved, folderId: folder ? folder.id : null });
  } catch (err) { next(err); }
}

function remove(req, res, next) {
  try {
    const file = File.findById(parseInt(req.params.id));
    if (!file) throw new NotFoundError('File');
    if (req.user.role !== 'admin' && file.uploaded_by !== req.user.id) throw new ForbiddenError();

    File.softDelete(file.id, req.user.id);
    logActivity(req.user.id, 'delete', 'file', file.id, req, fileLogMeta(file));
    res.json({ success: true, inRecycleBin: true, keepDays: trash.KEEP_DAYS });
  } catch (err) { next(err); }
}

// Recycle Bin. Members see and manage their own deleted uploads; admins see
// and manage everything that was deleted.

function canManage(req, file) {
  return req.user.role === 'admin' || file.uploaded_by === req.user.id;
}

function listTrash(req, res, next) {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const { rows, total } = File.listTrash({
      uploadedBy: req.user.role === 'admin' ? null : req.user.id,
      limit,
      offset: (page - 1) * limit,
    });
    res.json({ files: rows.map(trash.formatTrashItem), total, page, limit, keepDays: trash.KEEP_DAYS });
  } catch (err) { next(err); }
}

function restore(req, res, next) {
  try {
    const file = File.findDeletedById(parseInt(req.params.id, 10));
    if (!file) throw new NotFoundError('File in Recycle Bin');
    if (!canManage(req, file)) throw new ForbiddenError();
    File.restore(file.id);
    logActivity(req.user.id, 'restore', 'file', file.id, req, fileLogMeta(file));
    res.json({ file: File.format(File.findById(file.id)) });
  } catch (err) { next(err); }
}

function deleteForever(req, res, next) {
  try {
    const file = File.findDeletedById(parseInt(req.params.id, 10));
    if (!file) throw new NotFoundError('File in Recycle Bin');
    if (!canManage(req, file)) throw new ForbiddenError();
    logActivity(req.user.id, 'purge', 'file', file.id, req, fileLogMeta(file));
    trash.purgeFile(file);
    res.json({ success: true });
  } catch (err) { next(err); }
}

function emptyTrash(req, res, next) {
  try {
    const { rows } = File.listTrash({
      uploadedBy: req.user.role === 'admin' ? null : req.user.id,
      limit: 1_000_000,
    });
    rows.forEach(trash.purgeFile);
    logActivity(req.user.id, 'empty_trash', 'file', null, req, { count: rows.length });
    res.json({ removed: rows.length });
  } catch (err) { next(err); }
}

function fileLogMeta(file) {
  return { originalName: file.original_name, sizeBytes: file.size_bytes, fileType: file.file_type };
}

module.exports = {
  list, get, download, stream, thumbnail, recent, familyStash, search, move, downloadLinks, remove,
  listTrash, restore, deleteForever, emptyTrash,
};
