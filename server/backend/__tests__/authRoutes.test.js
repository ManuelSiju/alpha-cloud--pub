'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-test-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase } = require('../src/config/database');
const { errorHandler } = require('../src/utils/errors');
const pinLockout = require('../src/services/pinLockout');
const User = require('../src/models/User');

let app;

beforeAll(async () => {
  await initializeDatabase();
  app = express();
  app.use(express.json());
  app.use('/api/v1/auth', require('../src/routes/auth'));
  app.use('/api/v1/users', require('../src/routes/users'));
  app.use('/api/v1/storage', require('../src/routes/storage'));
  app.use(errorHandler);
});

afterAll(() => {
  closeDatabase?.();
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => pinLockout.reset());

const as = (email) => ({ 'Tailscale-User-Login': email, 'Tailscale-User-Name': 'Test' });

test('requires Tailscale identity', async () => {
  await request(app).get('/api/v1/auth/whoami').expect(401);
});

test('setup, verify, and wrong PIN reports attempts left', async () => {
  const h = as('a@example.com');
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '1234' }).expect(200);
  const who = await request(app).get('/api/v1/auth/whoami').set(h).expect(200);
  expect(who.body.user.hasPIN).toBe(true);
  expect(who.body.user.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  expect(Number.isNaN(Date.parse(who.body.user.createdAt))).toBe(false);
  expect(Array.isArray(who.body.user.serverStorage.drives)).toBe(true);
  await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '1234' }).expect(200);
  const bad = await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '0000' }).expect(401);
  expect(bad.body.details.attemptsRemaining).toBe(4);
});

test('locks out after repeated failures, even for the right PIN', async () => {
  const h = as('b@example.com');
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '1111' }).expect(200);
  for (let i = 0; i < 4; i++) {
    await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '9999' }).expect(401);
  }
  const locked = await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '9999' }).expect(429);
  expect(locked.body.details.retryAfterSeconds).toBe(30);
  await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '1111' }).expect(429);
});

test('changing a PIN requires the current PIN', async () => {
  const h = as('c@example.com');
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '2222' }).expect(200);
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '3333' }).expect(400);
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '3333', currentPin: '0000' }).expect(401);
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '3333', currentPin: '2222' }).expect(200);
  await request(app).post('/api/v1/auth/verify-pin').set(h).send({ pin: '3333' }).expect(200);
});

test('admin can reset a PIN; partial user update keeps other fields', async () => {
  await request(app).get('/api/v1/auth/whoami').set(as('admin@example.com')).expect(200);
  const admin = require('../src/config/database').getDb()
    .prepare('SELECT id FROM users WHERE tailscale_email = ?').get('admin@example.com');
  User.update(admin.id, { role: 'admin' });

  const h = as('d@example.com');
  await request(app).post('/api/v1/auth/setup-pin').set(h).send({ pin: '4444' }).expect(200);
  const d = (await request(app).get('/api/v1/auth/whoami').set(h)).body.user;

  await request(app).put(`/api/v1/users/${d.id}`).set(as('admin@example.com')).send({ role: 'admin' }).expect(200);
  expect(User.findById(d.id).name).toBe('Test');

  await request(app).post(`/api/v1/users/${d.id}/reset-pin`).set(as('admin@example.com')).expect(200);
  expect(User.findById(d.id).pin_hash).toBeNull();
  // A regular user cannot reset anyone's PIN.
  await request(app).post(`/api/v1/users/${d.id}/reset-pin`).set(as('e@example.com')).expect(403);
});

test('storage stats include the signed-in user\'s own counts', async () => {
  const res = await request(app).get('/api/v1/storage/stats').set(as('f@example.com')).expect(200);
  expect(res.body.stats.mine).toEqual({ photos: 0, videos: 0, documents: 0 });
  expect(typeof res.body.stats.totalFiles).toBe('number');
});
