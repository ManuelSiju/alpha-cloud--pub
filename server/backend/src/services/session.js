'use strict';

// App sessions (audit M-2). Entering the PIN in the app (POST /auth/verify-pin,
// or setting it the first time) returns a signed token valid for 2 hours.
// While the app is in use the server quietly renews it (see renewal()), up
// to 12 hours after the PIN was entered; after that the PIN is needed again.
// Every API route except whoami and PIN setup/verify needs it in
// "Authorization: Bearer <token>", so a program on a family device that only
// has the Tailscale login can't use the API without the PIN.
//
// A token is bound to the user id, their Tailscale login and their
// session_version. "Sign out all devices" raises session_version, which
// invalidates every token issued before.
//
// Download links for "Share" are separate: a short signed URL for one file
// (?sig=&exp=), so a family member can open it in a browser.

const crypto = require('crypto');
const { getDb } = require('../config/database');

const TTL_MS = 2 * 60 * 60 * 1000;
// A token older than this gets a fresh one with the next API response.
const RENEW_AFTER_MS = 15 * 60 * 1000;
// Renewals never reach past this point after the PIN was entered.
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let keyCache = null;
function key() {
  if (keyCache) return keyCache;
  // SESSION_SECRET when set; otherwise derived from PIN_SALT, so an update
  // works before `make env` has added the new setting.
  const raw = process.env.SESSION_SECRET || process.env.PIN_SALT || '';
  if (raw.length < 16 && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET is not set (run: make env)');
  }
  keyCache = Buffer.from(crypto.hkdfSync('sha256', raw || crypto.randomBytes(32), 'alpha-cloud', 'session-v1', 32));
  return keyCache;
}

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const mac = (data) => crypto.createHmac('sha256', key()).update(data).digest();

function versionOf(userId) {
  const row = getDb().prepare('SELECT session_version FROM users WHERE id = ?').get(userId);
  return row ? row.session_version : null;
}

function sign(payload) {
  const body = b64(JSON.stringify(payload));
  return { token: `${body}.${b64(mac(body))}`, expiresAt: new Date(payload.x).toISOString() };
}

/** { token, expiresAt } for this user. s = when the PIN was entered. */
function issue(user, now = Date.now()) {
  return sign({ u: user.id, e: String(user.email).toLowerCase(), v: versionOf(user.id) ?? 0, s: now, x: now + TTL_MS });
}

/**
 * Checks a token against the Tailscale login of this request.
 * Returns { ok: true, userId } or { ok: false, code } with code
 * SESSION_REQUIRED | SESSION_INVALID | SESSION_EXPIRED | SESSION_REVOKED.
 */
function check(token, email, now = Date.now()) {
  if (typeof token !== 'string' || !token) return { ok: false, code: 'SESSION_REQUIRED' };
  const [body, sig] = token.split('.');
  if (!body || !sig || token.length > 1024) return { ok: false, code: 'SESSION_INVALID' };
  const expected = mac(body);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return { ok: false, code: 'SESSION_INVALID' };
  }
  let p;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return { ok: false, code: 'SESSION_INVALID' };
  }
  if (!email || p.e !== String(email).toLowerCase()) return { ok: false, code: 'SESSION_INVALID' };
  if (!(p.x > now)) return { ok: false, code: 'SESSION_EXPIRED' };
  if (versionOf(p.u) !== p.v) return { ok: false, code: 'SESSION_REVOKED' };
  return { ok: true, userId: p.u, payload: p };
}

/**
 * A renewed { token, expiresAt } for a payload that check() accepted, or null
 * when it is still fresh or already at the 12-hour limit.
 */
function renewal(p, now = Date.now()) {
  if (!Number.isSafeInteger(p.s) || p.s > now) return null;
  const x = Math.min(now + TTL_MS, p.s + MAX_AGE_MS);
  if (now - (p.x - TTL_MS) < RENEW_AFTER_MS || x <= p.x) return null;
  return sign({ ...p, x });
}

/** Invalidates every token of this user ("Sign out all devices"). */
function revokeAll(userId) {
  getDb().prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(userId);
}

/** ?sig=&exp= for one thing (a file, a disk file) without a session. */
function signLink(subject, now = Date.now(), ttl = LINK_TTL_MS) {
  const exp = now + ttl;
  return { sig: b64(mac(`${subject}:${exp}`)).slice(0, 32), exp };
}

function checkLink(subject, sig, exp, now = Date.now()) {
  const e = Number(exp);
  if (!Number.isSafeInteger(e) || e <= now || typeof sig !== 'string') return false;
  const expected = Buffer.from(b64(mac(`${subject}:${e}`)).slice(0, 32));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const signDownload = (fileId, now) => signLink(`download:${fileId}`, now);
const checkDownload = (fileId, sig, exp, now) => checkLink(`download:${fileId}`, sig, exp, now);

module.exports = {
  TTL_MS,
  MAX_AGE_MS,
  RENEW_AFTER_MS,
  issue,
  check,
  renewal,
  revokeAll,
  signDownload,
  checkDownload,
  signLink,
  checkLink,
  _resetKey: () => { keyCache = null; },
};
