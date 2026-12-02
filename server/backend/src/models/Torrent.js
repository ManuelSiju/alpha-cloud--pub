'use strict';

const { getDb } = require('../config/database');
const { toIsoUtc } = require('../utils/helpers');

class Torrent {
  static create(data) {
    const db = getDb();
    const result = db.prepare(`
      INSERT OR IGNORE INTO torrents (torrent_hash, name, status, size_bytes, save_path, added_by, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.hash, data.name, data.status || 'downloading',
      data.sizeBytes || 0, data.savePath || '', data.addedBy,
      JSON.stringify(data.metadata || {})
    );
    return result.lastInsertRowid;
  }

  static findAll() {
    return getDb().prepare(`
      SELECT t.*, u.name as added_by_name
      FROM torrents t
      LEFT JOIN users u ON u.id = t.added_by
      ORDER BY t.added_at DESC
    `).all();
  }

  static findById(id) {
    return getDb().prepare('SELECT * FROM torrents WHERE id = ?').get(id);
  }

  static update(hash, fields) {
    const allowed = ['name', 'status', 'progress', 'size_bytes', 'download_rate', 'upload_rate', 'save_path', 'completed_at', 'metadata'];
    const updates = Object.entries(fields)
      .filter(([k]) => allowed.includes(k))
      .map(([k]) => `${k} = ?`);
    const values = Object.entries(fields)
      .filter(([k]) => allowed.includes(k))
      .map(([, v]) => typeof v === 'object' ? JSON.stringify(v) : v);

    if (updates.length === 0) return null;
    values.push(hash);
    return getDb().prepare(`UPDATE torrents SET ${updates.join(', ')} WHERE torrent_hash = ?`).run(...values);
  }

  static delete(hash) {
    return getDb().prepare('DELETE FROM torrents WHERE torrent_hash = ?').run(hash);
  }

  static format(torrent) {
    if (!torrent) return null;
    return {
      id: torrent.id,
      hash: torrent.torrent_hash,
      name: torrent.name,
      status: torrent.status,
      progress: torrent.progress,
      sizeBytes: torrent.size_bytes,
      downloadRate: torrent.download_rate,
      uploadRate: torrent.upload_rate,
      savePath: torrent.save_path,
      addedBy: torrent.added_by,
      addedByName: torrent.added_by_name,
      addedAt: toIsoUtc(torrent.added_at),
      completedAt: toIsoUtc(torrent.completed_at),
    };
  }
}

module.exports = Torrent;
