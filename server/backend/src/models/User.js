'use strict';

const { getDb } = require('../config/database');
const { parseJsonSafe, toIsoUtc } = require('../utils/helpers');

class User {
  static findById(id) {
    return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
  }

  static findAll() {
    return getDb().prepare('SELECT id, tailscale_email, name, role, storage_quota_gb, created_at, last_seen FROM users ORDER BY created_at DESC').all();
  }

  static update(id, fields) {
    const allowed = ['name', 'role', 'storage_quota_gb', 'pin_hash', 'settings'];
    // Skip undefined so partial updates never overwrite columns with NULL.
    const entries = Object.entries(fields).filter(([k, v]) => allowed.includes(k) && v !== undefined);
    const updates = entries.map(([k]) => `${k} = ?`);
    const values = entries.map(([, v]) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v));

    if (updates.length === 0) return null;
    values.push(id);
    return getDb().prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  }

  static delete(id) {
    return getDb().prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  static getStorageUsage(userId) {
    const row = getDb().prepare(
      'SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE uploaded_by = ? AND is_deleted = 0'
    ).get(userId);
    return row ? row.total : 0;
  }

  static getActiveSessions() {
    return getDb().prepare(`
      SELECT s.*, u.name, u.tailscale_email, u.role
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.is_active = 1 AND s.last_active > datetime('now', '-15 minutes')
      ORDER BY s.last_active DESC
    `).all();
  }

  static format(user) {
    if (!user) return null;
    return {
      id: user.id,
      email: user.tailscale_email,
      name: user.name,
      role: user.role,
      storageQuotaGb: user.storage_quota_gb,
      createdAt: toIsoUtc(user.created_at),
      lastSeen: toIsoUtc(user.last_seen),
      settings: parseJsonSafe(user.settings),
    };
  }
}

module.exports = User;
