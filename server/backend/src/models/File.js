'use strict';

const { getDb } = require('../config/database');
const { parseJsonSafe, toIsoUtc } = require('../utils/helpers');

/** WHERE clause shared by findAll and countAll. p: table prefix ('f.' or ''). */
function filters(p, { fileType, uploadedBy, folderId }) {
  const conditions = [`${p}is_deleted = 0`];
  const params = [];
  if (Array.isArray(fileType) && fileType.length) {
    conditions.push(`${p}file_type IN (${fileType.map(() => '?').join(', ')})`); params.push(...fileType);
  } else if (fileType) { conditions.push(`${p}file_type = ?`); params.push(fileType); }
  if (uploadedBy) { conditions.push(`${p}uploaded_by = ?`); params.push(uploadedBy); }
  if (folderId === null) conditions.push(`${p}folder_id IS NULL`);
  else if (folderId !== undefined) { conditions.push(`${p}folder_id = ?`); params.push(folderId); }
  return { where: conditions.join(' AND '), params };
}

class File {
  static create(data) {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO files (filename, original_name, file_path, file_type, mime_type, size_bytes, uploaded_by, storage_location, thumbnail_path, metadata, upload_key, folder_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.filename, data.originalName, data.filePath, data.fileType,
      data.mimeType, data.sizeBytes, data.uploadedBy, data.storageLocation || 'hot',
      data.thumbnailPath || null, JSON.stringify(data.metadata || {}), data.uploadKey || null,
      data.folderId || null
    );
    return db.prepare('SELECT * FROM files WHERE id = ?').get(result.lastInsertRowid);
  }

  static findById(id) {
    return getDb().prepare('SELECT f.*, u.name as uploader_name FROM files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.id = ? AND f.is_deleted = 0').get(id);
  }

  /**
   * folderId: undefined = files anywhere, null = only files not in a folder,
   * a number = only the files directly inside that folder.
   */
  static findAll({ fileType, uploadedBy, folderId, limit = 50, offset = 0, orderBy = 'uploaded_at', orderDir = 'DESC' } = {}) {
    const db = getDb();
    const { where, params } = filters('f.', { fileType, uploadedBy, folderId });
    params.push(limit, offset);

    return db.prepare(`
      SELECT f.*, u.name as uploader_name
      FROM files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE ${where}
      ORDER BY f.${orderBy} ${orderDir}
      LIMIT ? OFFSET ?
    `).all(...params);
  }

  static countAll({ fileType, uploadedBy, folderId } = {}) {
    const { where, params } = filters('', { fileType, uploadedBy, folderId });
    return getDb().prepare(`SELECT COUNT(*) as count FROM files WHERE ${where}`).get(...params).count;
  }

  /** Puts files into a folder (null: back to the top of My Stash). */
  static moveToFolder(ids, folderId) {
    const update = getDb().prepare('UPDATE files SET folder_id = ? WHERE id = ? AND is_deleted = 0');
    let moved = 0;
    for (const id of ids) moved += update.run(folderId, id).changes;
    return moved;
  }

  static findRecent(limit = 20, uploadedBy = null) {
    const db = getDb();
    if (uploadedBy) {
      return db.prepare('SELECT * FROM files WHERE is_deleted = 0 AND uploaded_by = ? ORDER BY uploaded_at DESC LIMIT ?').all(uploadedBy, limit);
    }
    return db.prepare('SELECT * FROM files WHERE is_deleted = 0 ORDER BY uploaded_at DESC LIMIT ?').all(limit);
  }

  /** The caller's earlier upload with this key (a retried request), if any. */
  static findByUploadKey(uploadedBy, uploadKey) {
    return getDb().prepare(
      'SELECT f.*, u.name as uploader_name FROM files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.uploaded_by = ? AND f.upload_key = ?'
    ).get(uploadedBy, uploadKey);
  }

  static updateProcessing(id, { thumbnailPath, metadata }) {
    return getDb().prepare('UPDATE files SET thumbnail_path = ?, metadata = ? WHERE id = ?')
      .run(thumbnailPath || null, JSON.stringify(metadata || {}), id);
  }

  /** Moves a file to the Recycle Bin. */
  static softDelete(id, userId = null) {
    return getDb().prepare(
      'UPDATE files SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, deleted_by = ? WHERE id = ?'
    ).run(userId, id);
  }

  /** A file in the Recycle Bin (null if it isn't there). */
  static findDeletedById(id) {
    return getDb().prepare(`
      SELECT f.*, u.name AS uploader_name, d.name AS deleted_by_name
      FROM files f
      LEFT JOIN users u ON u.id = f.uploaded_by
      LEFT JOIN users d ON d.id = f.deleted_by
      WHERE f.id = ? AND f.is_deleted = 1
    `).get(id);
  }

  static restore(id) {
    return getDb().prepare(
      'UPDATE files SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL WHERE id = ?'
    ).run(id);
  }

  /** Recycle Bin contents, newest deletion first. uploadedBy limits it to one person's files. */
  static listTrash({ uploadedBy = null, limit = 50, offset = 0 } = {}) {
    const where = uploadedBy ? 'f.is_deleted = 1 AND f.uploaded_by = ?' : 'f.is_deleted = 1';
    const params = uploadedBy ? [uploadedBy] : [];
    const db = getDb();
    const total = db.prepare(`SELECT COUNT(*) AS n FROM files f WHERE ${where}`).get(...params).n;
    const rows = db.prepare(`
      SELECT f.*, u.name AS uploader_name, d.name AS deleted_by_name
      FROM files f
      LEFT JOIN users u ON u.id = f.uploaded_by
      LEFT JOIN users d ON d.id = f.deleted_by
      WHERE ${where}
      ORDER BY f.deleted_at DESC, f.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    return { rows, total };
  }

  /** Bin entries deleted more than `days` ago. */
  static findExpiredTrash(days) {
    return getDb().prepare(
      `SELECT * FROM files WHERE is_deleted = 1 AND deleted_at < datetime('now', ?)`
    ).all(`-${parseInt(days, 10)} days`);
  }

  /** Removes the row for good (faces go with it). */
  static purge(id) {
    return getDb().prepare('DELETE FROM files WHERE id = ?').run(id);
  }

  static updatePath(id, filePath, storageLocation) {
    return getDb().prepare('UPDATE files SET file_path = ?, storage_location = ? WHERE id = ?').run(filePath, storageLocation, id);
  }

  static findOlderThan(days, location = 'hot') {
    return getDb().prepare(`
      SELECT * FROM files
      WHERE storage_location = ? AND is_deleted = 0
      AND uploaded_at < datetime('now', '-${parseInt(days)} days')
    `).all(location);
  }

  static format(file) {
    if (!file) return null;
    return {
      id: file.id,
      filename: file.filename,
      originalName: file.original_name,
      fileType: file.file_type,
      mimeType: file.mime_type,
      sizeBytes: file.size_bytes,
      uploadedBy: file.uploaded_by,
      uploaderName: file.uploader_name,
      uploadedAt: toIsoUtc(file.uploaded_at),
      storageLocation: file.storage_location,
      thumbnailPath: file.thumbnail_path,
      metadata: parseJsonSafe(file.metadata),
      // false until the background worker has made the thumbnail and read metadata
      processed: !!parseJsonSafe(file.metadata).processed,
      folderId: file.folder_id ?? null,
    };
  }
}

module.exports = File;
