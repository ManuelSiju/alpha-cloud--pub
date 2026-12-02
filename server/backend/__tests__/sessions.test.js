'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-sess-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.SESSION_SECRET = 's'.repeat(64);
process.env.ADMIN_EMAILS = 'admin@example.com';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const { requireSession } = require('../src/middleware/session');
const session = require('../src/services/session');

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
const as = (h, token) => (token ? { ...h, Authorization: `Bearer ${token}` } : h);

async function signIn(h, pin = '1234') {
  const first = await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin });
  if (first.status === 200) return first.body.token;
  return (await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin }).expect(200)).body.token;
}

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1', requireSession);
  app.use('/api/v1/auth', require('../src/routes/auth'));
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use('/api/v1/users', require('../src/routes/users'));
  app.use('/api/v1/admin', require('../src/routes/admin'));
  app.use(errorHandler);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('before the PIN only whoami and PIN setup/verify work', async () => {
  await request(app).get('/api/v1/auth/whoami').set(mom).expect(200);
  const res = await request(app).get('/api/v1/files').set(mom).expect(401);
  expect(res.body.code).toBe('SESSION_REQUIRED');
  await request(app).patch('/api/v1/auth/me').set(mom).send({ name: 'X' }).expect(401);
});

test('setting or entering the PIN returns a 2-hour token that unlocks the API', async () => {
  const setup = await request(app).post('/api/v1/auth/setup-pin').set(mom).send({ pin: '1234' }).expect(200);
  expect(setup.body.token).toBeTruthy();
  const left = Date.parse(setup.body.expiresAt) - Date.now();
  expect(left).toBeGreaterThan(1.9 * 3600_000);
  expect(left).toBeLessThanOrEqual(2 * 3600_000);
  await request(app).get('/api/v1/files').set(as(mom, setup.body.token)).expect(200);

  const wrong = await request(app).post('/api/v1/auth/verify-pin').set(mom).send({ pin: '9999' }).expect(401);
  expect(wrong.body.token).toBeUndefined();
  const token = await signIn(mom);
  await request(app).get('/api/v1/files').set(as(mom, token)).expect(200);
});

test('a token only works for the Tailscale login it was issued to, and not when tampered or expired', async () => {
  const token = await signIn(mom);
  await signIn(admin);
  const stolen = await request(app).get('/api/v1/files').set(as(admin, token)).expect(401);
  expect(stolen.body.code).toBe('SESSION_INVALID');
  const [body] = token.split('.');
  await request(app).get('/api/v1/files').set(as(mom, `${body}.AAAA`)).expect(401);
  const forged = Buffer.from(JSON.stringify({ u: idOf('mom@example.com'), e: 'mom@example.com', v: 0, x: Date.now() + 1e9 })).toString('base64url');
  await request(app).get('/api/v1/files').set(as(mom, `${forged}.${token.split('.')[1]}`)).expect(401);

  const old = session.issue({ id: idOf('mom@example.com'), email: 'mom@example.com' }, Date.now() - session.TTL_MS - 1000);
  const expired = await request(app).get('/api/v1/files').set(as(mom, old.token)).expect(401);
  expect(expired.body.code).toBe('SESSION_EXPIRED');
});

test('Sign out all devices: admin only, and every earlier token stops working', async () => {
  const momToken = await signIn(mom);
  const adminToken = await signIn(admin);
  await request(app).post(`/api/v1/users/${idOf('admin@example.com')}/sign-out-all`).set(as(mom, momToken)).expect(403);
  await request(app).post(`/api/v1/users/${idOf('mom@example.com')}/sign-out-all`).set(as(admin, adminToken)).expect(200);
  const res = await request(app).get('/api/v1/files').set(as(mom, momToken)).expect(401);
  expect(res.body.code).toBe('SESSION_REVOKED');
  await request(app).get('/api/v1/files').set(as(mom, await signIn(mom))).expect(200);
  await request(app).get('/api/v1/files').set(as(admin, adminToken)).expect(200); // others unaffected
});

test('signed Share links download one file without a session; nothing else', async () => {
  const token = await signIn(mom);
  const p = path.join(tmp, 'a.jpg');
  fs.writeFileSync(p, 'jpeg');
  const fileId = getDb().prepare(`INSERT INTO files (filename, original_name, file_path, file_type, mime_type, uploaded_by, size_bytes)
    VALUES ('a.jpg', 'a.jpg', ?, 'photo', 'image/jpeg', ?, 4)`).run(p, idOf('mom@example.com')).lastInsertRowid;
  const { links } = (await request(app).post('/api/v1/files/links').set(as(mom, token)).send({ fileIds: [fileId] }).expect(200)).body;
  const link = links[0].path;
  await request(app).get(`/api/v1${link}`).set(mom).expect(200);
  await request(app).get(`/api/v1${link.replace(/sig=[^&]+/, 'sig=x'.padEnd(36, 'x'))}`).set(mom).expect(401);
  await request(app).get(`/api/v1${link.replace(`/files/${fileId}/`, `/files/${fileId + 1}/`)}`).set(mom).expect(401);
  await request(app).get(`/api/v1/files/${fileId}/stream?${link.split('?')[1]}`).set(mom).expect(401);
  const exp = Date.now() - 1;
  const { sig } = session.signDownload(fileId, exp - 7 * 24 * 3600_000);
  await request(app).get(`/api/v1/files/${fileId}/download?exp=${exp}&sig=${sig}`).set(mom).expect(401);
});

test('A session lasts 2 hours and is renewed quietly while in use, up to 12 hours', async () => {
  await signIn(mom);
  const user = { id: idOf('mom@example.com'), email: 'mom@example.com' };
  expect(session.TTL_MS).toBe(2 * 60 * 60 * 1000);

  // Fresh token: no renewal header.
  const fresh = session.issue(user);
  const r1 = await request(app).get('/api/v1/files').set(as(mom, fresh.token)).expect(200);
  expect(r1.headers['x-session-token']).toBeUndefined();

  // 20 minutes old: a new token that runs 2 hours from now, and it works.
  const older = session.issue(user, Date.now() - 20 * 60 * 1000);
  const r2 = await request(app).get('/api/v1/files').set(as(mom, older.token)).expect(200);
  const renewed = r2.headers['x-session-token'];
  expect(renewed).toBeTruthy();
  expect(Date.parse(r2.headers['x-session-expires'])).toBeGreaterThan(Date.parse(older.expiresAt));
  await request(app).get('/api/v1/files').set(as(mom, renewed)).expect(200);

  // Renewal never goes past 12 hours after the PIN.
  const start = Date.now() - session.MAX_AGE_MS + 30 * 60 * 1000;
  const p = session.check(session.issue(user, start).token, user.email, start + 20 * 60 * 1000).payload;
  const near = session.renewal(p, Date.now() - 60 * 1000);
  expect(Date.parse(near.expiresAt)).toBe(start + session.MAX_AGE_MS);
  const capped = session.check(near.token, user.email).payload;
  expect(session.renewal(capped, Date.now())).toBeNull();

  // Revoked or expired tokens are never renewed.
  session.revokeAll(user.id);
  const r3 = await request(app).get('/api/v1/files').set(as(mom, renewed)).expect(401);
  expect(r3.headers['x-session-token']).toBeUndefined();
});
