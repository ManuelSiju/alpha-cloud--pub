'use strict';

// Requires an app session (see services/session.js) on every API route
// except the few the app needs before the PIN is entered. Mounted on /api/v1
// in server.js, ahead of the routers.

const session = require('../services/session');
const { isTrustedSource } = require('./security');

// Reachable with the Tailscale login alone: who am I, set a PIN, check a PIN.
const OPEN = new Set(['GET /auth/whoami', 'POST /auth/setup-pin', 'POST /auth/verify-pin']);

const MESSAGES = {
  SESSION_REQUIRED: 'Enter your PIN in the app to continue.',
  SESSION_INVALID: 'Your session is not valid. Enter your PIN again.',
  SESSION_EXPIRED: 'Your session ended. Enter your PIN again.',
  SESSION_REVOKED: 'You were signed out on all devices. Enter your PIN again.',
};

function requireSession(req, res, next) {
  if (req.method === 'OPTIONS' || OPEN.has(`${req.method} ${req.path}`)) return next();

  // Signed "Share" download links work without a session (one file, 7 days).
  const dl = /^\/files\/(\d+)\/download$/.exec(req.path);
  if (dl && (req.method === 'GET' || req.method === 'HEAD')
    && session.checkDownload(Number(dl[1]), req.query.sig, req.query.exp)) {
    return next();
  }

  // Signed disk-file links (Download Manager), one file, 1 day.
  const df = /^\/disks\/([A-Za-z0-9-]{1,64})\/file$/.exec(req.path);
  if (df && (req.method === 'GET' || req.method === 'HEAD') && typeof req.query.path === 'string'
    && session.checkLink(`disk:${df[1]}:${req.query.path}`, req.query.sig, req.query.exp)) {
    return next();
  }

  const email = isTrustedSource(req) ? req.get('Tailscale-User-Login') : null;
  if (!email && process.env.DEV_AUTH_BYPASS === 'true' && process.env.NODE_ENV !== 'production') return next();

  const m = /^Bearer\s+(\S+)$/i.exec(req.get('Authorization') || '');
  const result = session.check(m ? m[1] : null, email);
  if (!result.ok) {
    return res.status(401).json({ error: MESSAGES[result.code], code: result.code });
  }
  req.sessionUserId = result.userId;
  // Quiet renewal while the app is in use: the app stores the new token.
  const renewed = session.renewal(result.payload);
  if (renewed) {
    res.set('X-Session-Token', renewed.token);
    res.set('X-Session-Expires', renewed.expiresAt);
  }
  next();
}

module.exports = { requireSession, OPEN };
