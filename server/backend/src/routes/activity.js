'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const { getDb } = require('../config/database');
const { ValidationError } = require('../utils/errors');
const { parseJsonSafe, toIsoUtc } = require('../utils/helpers');
const shares = require('../services/shares');
const disks = require('../services/disks');

router.use(tailscaleAuth);

const ACTIONS = [
  'upload', 'delete', 'download', 'add_torrent', 'delete_torrent',
  'role_change', 'reset_pin', 'remove_user', 'name_person', 'restore', 'purge', 'empty_trash',
  'folder_create', 'folder_rename', 'folder_delete', 'move', 'share_create', 'share_revoke',
  'qb_on', 'qb_off', 'qb_auto_off', 'qb_keep_on', 'sign_out_all', 'storage_warning',
  'disk_plugged', 'disk_removed', 'disk_browse', 'disk_import', 'disk_ejected', 'disk_auto_unmount',
  'disk_format', 'backup_started', 'backup_finished', 'backup_failed',
];

// Activity feed. Admins see the whole family; members only their own entries.
router.get('/', (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const conditions = ['1 = 1'];
    const params = [];

    if (!isAdmin) {
      conditions.push('al.user_id = ?'); params.push(req.user.id);
    } else if (req.query.member) {
      conditions.push('al.user_id = ?'); params.push(parseInt(req.query.member, 10) || 0);
    }
    if (req.query.action) {
      if (!ACTIONS.includes(req.query.action)) throw new ValidationError('Invalid action');
      conditions.push('al.action = ?'); params.push(req.query.action);
    }
    if (req.query.days) {
      const days = parseInt(req.query.days, 10);
      if (!(days > 0 && days <= 3650)) throw new ValidationError('Invalid days');
      conditions.push("al.timestamp >= datetime('now', ?)"); params.push(`-${days} days`);
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
      conditions.push("COALESCE(json_extract(al.metadata, '$.originalName'), json_extract(al.metadata, '$.title'), json_extract(al.metadata, '$.folderName'), f.original_name, '') LIKE ? ESCAPE '\\'");
      params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    }

    const from = `
      FROM activity_log al
      LEFT JOIN users u ON u.id = al.user_id
      LEFT JOIN files f ON al.resource_type = 'file' AND f.id = al.resource_id
      LEFT JOIN shares s ON al.resource_type = 'share' AND s.id = al.resource_id
      WHERE ${conditions.join(' AND ')}`;
    const db = getDb();
    const total = db.prepare(`SELECT COUNT(*) AS count ${from}`).get(...params).count;
    const rows = db.prepare(`
      SELECT al.id, al.action, al.resource_type, al.resource_id, al.timestamp, al.metadata,
             u.id AS actor_id, u.name AS actor_name, u.tailscale_email AS actor_email,
             f.original_name, f.size_bytes, f.file_type,
             s.id AS share_id, s.created_by AS share_owner, s.expires_at_ms, s.revoked_at_ms
      ${from}
      ORDER BY al.timestamp DESC, al.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, (page - 1) * limit);

    const now = Date.now();
    const items = rows.map((r) => {
      const meta = parseJsonSafe(r.metadata);
      const isFile = r.resource_type === 'file';
      return {
        id: r.id,
        timestamp: toIsoUtc(r.timestamp),
        action: r.action,
        actor: r.actor_id ? { id: r.actor_id, name: r.actor_name, email: isAdmin ? r.actor_email : undefined } : null,
        file: isFile ? {
          id: r.resource_id,
          name: meta.originalName || r.original_name || 'Deleted file',
          sizeBytes: meta.sizeBytes ?? r.size_bytes ?? null,
          fileType: meta.fileType || r.file_type || null,
        } : null,
        metadata: meta,
        // Disk plug-ins: still connected? (The app shows Back up only then.)
        disk: r.action === 'disk_plugged' && meta.diskId
          ? { id: meta.diskId, model: meta.model || null, connected: disks.connected(meta.diskId, meta.mountedAt) }
          : null,
        // Links: whether it still works, so an admin can withdraw it from here.
        share: r.share_id ? {
          id: r.share_id,
          createdBy: r.share_owner,
          status: shares.statusOf({ revoked_at_ms: r.revoked_at_ms, expires_at_ms: r.expires_at_ms }, now),
          expiresAt: new Date(r.expires_at_ms).toISOString(),
        } : null,
      };
    });

    res.json({ items, total, page, limit });
  } catch (err) { next(err); }
});

module.exports = router;
