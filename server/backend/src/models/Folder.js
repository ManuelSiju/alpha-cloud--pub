'use strict';

const { getDb } = require('../config/database');
const { toIsoUtc } = require('../utils/helpers');
const { ValidationError } = require('../utils/errors');

const NAME_MAX = 60;
/** Folders inside folders: deep enough for "Trips > 2026 > Goa", not a maze. */
const MAX_DEPTH = 5;

const SELECT = `
  SELECT fo.*, u.name AS owner_name,
    (SELECT COUNT(*) FROM files f WHERE f.folder_id = fo.id AND f.is_deleted = 0) AS file_count,
    (SELECT COUNT(*) FROM folders c WHERE c.parent_id = fo.id) AS folder_count,
    (SELECT COALESCE(SUM(f.size_bytes), 0) FROM files f WHERE f.folder_id = fo.id AND f.is_deleted = 0) AS size_bytes
  FROM folders fo LEFT JOIN users u ON u.id = fo.owner_id`;

/** Trimmed, single-spaced name, or a ValidationError explaining what's wrong. */
function cleanName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new ValidationError('Give the folder a name');
  if (name.length > NAME_MAX) throw new ValidationError(`Folder names can be up to ${NAME_MAX} characters`);
  if (/[/\\\u0000-\u001f]/.test(name)) throw new ValidationError('Folder names cannot contain / or \\');
  if (name === '.' || name === '..') throw new ValidationError('Choose a different name');
  return name;
}

class Folder {
  static findById(id) {
    return getDb().prepare(`${SELECT} WHERE fo.id = ?`).get(id) || null;
  }

  /** Folders at one level. parentId null: top level. ownerId null: everyone's. */
  static list({ parentId = null, ownerId = null } = {}) {
    const conditions = [parentId ? 'fo.parent_id = ?' : 'fo.parent_id IS NULL'];
    const params = parentId ? [parentId] : [];
    if (ownerId) { conditions.push('fo.owner_id = ?'); params.push(ownerId); }
    return getDb().prepare(`${SELECT} WHERE ${conditions.join(' AND ')}
      ORDER BY fo.updated_at DESC, fo.id DESC`).all(...params);
  }

  /** Every folder one member owns, at any level (for "Move to folder"). */
  static listByOwner(ownerId) {
    return getDb().prepare(`${SELECT} WHERE fo.owner_id = ? ORDER BY fo.name COLLATE NOCASE`).all(ownerId);
  }

  /** Up to 3 newest photos/videos in the folder, for its cover. */
  static coverIds(id) {
    return getDb().prepare(`SELECT id FROM files WHERE folder_id = ? AND is_deleted = 0
      AND file_type IN ('photo', 'video') ORDER BY uploaded_at DESC, id DESC LIMIT 3`)
      .all(id).map((r) => r.id);
  }

  /** The folder and its parents, top level first: for the breadcrumb. */
  static path(id) {
    return getDb().prepare(`
      WITH RECURSIVE up(id, name, parent_id, depth) AS (
        SELECT id, name, parent_id, 0 FROM folders WHERE id = ?
        UNION ALL
        SELECT f.id, f.name, f.parent_id, up.depth + 1 FROM folders f JOIN up ON f.id = up.parent_id
      )
      SELECT id, name FROM up ORDER BY depth DESC`).all(id);
  }

  /** The folder and every folder inside it, at any depth. */
  static subtreeIds(id) {
    return getDb().prepare(`
      WITH RECURSIVE down(id) AS (
        SELECT ? UNION ALL SELECT f.id FROM folders f JOIN down ON f.parent_id = down.id
      )
      SELECT id FROM down`).all(id).map((r) => r.id);
  }

  static create({ name, ownerId, parentId = null }) {
    const db = getDb();
    const id = db.prepare('INSERT INTO folders (name, owner_id, parent_id) VALUES (?, ?, ?)')
      .run(name, ownerId, parentId).lastInsertRowid;
    if (parentId) Folder.touch(parentId);
    return Folder.findById(id);
  }

  static rename(id, name) {
    getDb().prepare('UPDATE folders SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(name, id);
    return Folder.findById(id);
  }

  /** Moves the folder up its list (something was added to it). */
  static touch(id) {
    getDb().prepare('UPDATE folders SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
  }

  /**
   * Deletes a folder and the folders inside it. Their files go to the Recycle
   * Bin first (as deleted by userId), all in one transaction.
   * Returns { folders, files } counts.
   */
  static remove(id, userId) {
    const db = getDb();
    return db.transaction(() => {
      const ids = Folder.subtreeIds(id);
      const marks = ids.map(() => '?').join(', ');
      const files = db.prepare(`UPDATE files SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, deleted_by = ?
        WHERE is_deleted = 0 AND folder_id IN (${marks})`).run(userId, ...ids).changes;
      db.prepare('DELETE FROM folders WHERE id = ?').run(id); // children cascade
      return { folders: ids.length, files };
    })();
  }

  static format(row, { covers = true } = {}) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      ownerId: row.owner_id,
      ownerName: row.owner_name || null,
      parentId: row.parent_id ?? null,
      fileCount: row.file_count ?? 0,
      folderCount: row.folder_count ?? 0,
      sizeBytes: row.size_bytes ?? 0,
      coverFileIds: covers ? Folder.coverIds(row.id) : [],
      createdAt: toIsoUtc(row.created_at),
      updatedAt: toIsoUtc(row.updated_at),
    };
  }
}

Folder.NAME_MAX = NAME_MAX;
Folder.MAX_DEPTH = MAX_DEPTH;
Folder.cleanName = cleanName;

module.exports = Folder;
