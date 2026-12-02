'use strict';

// Notifications the app shows (bell, toast) with optional action buttons.
// There is no push service: the app asks for them while it is open.
//
// An action is { label, method, path, body?, adminOnly?, style? }: the app
// calls that API route when tapped (the route checks permissions itself), or
// { label, navigate, params? } to open a screen.

const { getDb } = require('../config/database');
const { toIsoUtc, parseJsonSafe } = require('../utils/helpers');

function create({ audience = 'all', userId = null, kind, ref = null, title, body = null, actions = [], progress = null, ttlMs = null }) {
  const db = getDb();
  return db.prepare(`INSERT INTO notifications (audience, user_id, kind, ref, title, body, actions, progress, expires_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    audience, userId, kind, ref, title, body, JSON.stringify(actions), progress,
    ttlMs ? Date.now() + ttlMs : null,
  ).lastInsertRowid;
}

/** Updates an ongoing notification (progress) in place; creates it if missing. */
function upsert(ref, fields) {
  const row = getDb().prepare('SELECT id FROM notifications WHERE ref = ? AND resolved_at_ms IS NULL ORDER BY id DESC LIMIT 1').get(ref);
  if (!row) return create({ ...fields, ref });
  getDb().prepare('UPDATE notifications SET title = ?, body = ?, progress = ?, actions = ? WHERE id = ?')
    .run(fields.title, fields.body ?? null, fields.progress ?? null, JSON.stringify(fields.actions || []), row.id);
  return row.id;
}

/** Hides every open notification with this ref (prefix match with '%'). */
function resolve(ref) {
  const op = ref.endsWith('%') ? 'LIKE' : '=';
  getDb().prepare(`UPDATE notifications SET resolved_at_ms = ? WHERE ref ${op} ? AND resolved_at_ms IS NULL`).run(Date.now(), ref);
}

function listFor(user, limit = 30) {
  const isAdmin = user.role === 'admin';
  const rows = getDb().prepare(`
    SELECT n.* FROM notifications n
    WHERE n.resolved_at_ms IS NULL
      AND (n.expires_at_ms IS NULL OR n.expires_at_ms > ?)
      AND (n.audience = 'all' OR (n.audience = 'admins' AND ?) OR (n.audience = 'user' AND n.user_id = ?))
      AND NOT EXISTS (SELECT 1 FROM notification_dismissals d WHERE d.notification_id = n.id AND d.user_id = ?)
    ORDER BY n.id DESC LIMIT ?`).all(Date.now(), isAdmin ? 1 : 0, user.id, user.id, limit);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    progress: r.progress,
    createdAt: toIsoUtc(r.created_at),
    // Members never see admin-only buttons.
    actions: parseJsonSafe(r.actions, []).filter((a) => isAdmin || !a.adminOnly),
  }));
}

function dismiss(id, userId) {
  getDb().prepare('INSERT OR IGNORE INTO notification_dismissals (notification_id, user_id) VALUES (?, ?)').run(id, userId);
}

function prune() {
  getDb().prepare("DELETE FROM notifications WHERE created_at < datetime('now', '-14 days')").run();
}

module.exports = { create, upsert, resolve, listFor, dismiss, prune };
