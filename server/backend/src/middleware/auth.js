'use strict';

const { getDb } = require('../config/database');
const { UnauthorizedError } = require('../utils/errors');
const logger = require('../utils/logger');
const { isTrustedSource } = require('./security');

async function tailscaleAuth(req, _res, next) {
  try {
    // Identity headers count only when they come from `tailscale serve`, not
    // from another container or program on this machine.
    if (!isTrustedSource(req)) {
      logger.warn('Identity headers from an untrusted address ignored', { from: req.socket?.remoteAddress, path: req.path });
      throw new UnauthorizedError('Tailscale authentication required');
    }
    let email = req.headers['tailscale-user-login'];
    let name = req.headers['tailscale-user-name'];
    const deviceName = req.headers['tailscale-device-name'];

    // Local development without Tailscale (never in production): everyone is
    // one real admin user, so every screen of the app works.
    const devUser = !email && process.env.DEV_AUTH_BYPASS === 'true' && process.env.NODE_ENV !== 'production';
    if (devUser) {
      email = process.env.DEV_USER_EMAIL || 'dev@localhost';
      name = 'Developer';
    }

    if (!email) throw new UnauthorizedError('Tailscale authentication required');

    const db = getDb();

    let user = db.prepare('SELECT * FROM users WHERE tailscale_email = ?').get(email);

    if (!user) {
      const result = db.prepare(
        'INSERT INTO users (tailscale_email, name, tailscale_device_id, last_seen) VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
      ).run(email, name || email.split('@')[0], deviceName || null);

      user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
      logger.info('New user registered', { email, name });
    } else {
      db.prepare('UPDATE users SET last_seen = CURRENT_TIMESTAMP, tailscale_device_id = ? WHERE id = ?')
        .run(deviceName || user.tailscale_device_id, user.id);
    }

    // Owners listed in ADMIN_EMAILS become admin on login. Never demotes, so
    // `make admin` and the Admin Panel stay in control of everyone else.
    if (user.role !== 'admin' && (devUser || isBootstrapAdmin(email))) {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
      user.role = 'admin';
      logger.info('Promoted to admin from ADMIN_EMAILS', { email });
    }

    upsertSession(db, user.id, deviceName, req.ip);

    req.user = {
      id: user.id,
      email: user.tailscale_email,
      name: user.name,
      role: user.role,
      storageQuotaGb: user.storage_quota_gb,
      hasPIN: !!user.pin_hash,
    };

    next();
  } catch (err) {
    next(err);
  }
}

function isBootstrapAdmin(email) {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(String(email).toLowerCase());
}

function upsertSession(db, userId, deviceName, ip) {
  const existing = db.prepare(
    'SELECT id FROM sessions WHERE user_id = ? AND device_name = ?'
  ).get(userId, deviceName || 'unknown');

  if (existing) {
    db.prepare('UPDATE sessions SET last_active = CURRENT_TIMESTAMP, tailscale_ip = ?, is_active = 1 WHERE id = ?')
      .run(ip || null, existing.id);
  } else {
    db.prepare('INSERT INTO sessions (user_id, device_name, tailscale_ip) VALUES (?, ?, ?)')
      .run(userId, deviceName || 'unknown', ip || null);
  }
}

function logActivity(userId, action, resourceType, resourceId, req, metadata = {}) {
  try {
    const db = getDb();
    db.prepare(
      'INSERT INTO activity_log (user_id, action, resource_type, resource_id, ip_address, user_agent, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, action, resourceType, resourceId, req?.ip ?? null, req?.headers?.['user-agent'] || null, JSON.stringify(metadata));
  } catch (err) {
    logger.warn('Failed to log activity', { error: err.message });
  }
}

module.exports = { tailscaleAuth, logActivity };
