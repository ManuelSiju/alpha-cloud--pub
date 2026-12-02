'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-family-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = ' Owner@Example.com , other-owner@example.com';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { errorHandler } = require('../src/utils/errors');
const File = require('../src/models/File');
const { logActivity } = require('../src/middleware/auth');

let app;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const as = (email, name = 'Test User') => ({ 'Tailscale-User-Login': email, 'Tailscale-User-Name': name });
const owner = as('owner@example.com', 'Manuel Siju');
const member = as('mom@example.com', 'Mom');

function addFile(userId, name, type = 'photo', size = 1000) {
  const f = File.create({
    filename: `${Date.now()}-${name}`, originalName: name, filePath: path.join(tmp, `${Math.random()}-${name}`),
    fileType: type, mimeType: 'image/jpeg', sizeBytes: size, uploadedBy: userId,
  });
  logActivity(userId, 'upload', 'file', f.id, { ip: '127.0.0.1', headers: {} },
    { originalName: name, sizeBytes: size, fileType: type });
  return f;
}
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;

beforeAll(async () => {
  await initializeDatabase();
  app = express();
  app.use(express.json());
  app.use('/api/v1/auth', require('../src/routes/auth'));
  app.use('/api/v1/users', require('../src/routes/users'));
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use('/api/v1/activity', require('../src/routes/activity'));
  app.use(errorHandler);

  await request(app).get('/api/v1/auth/whoami').set(owner).expect(200);
  await request(app).get('/api/v1/auth/whoami').set(member).expect(200);
  addFile(idOf('owner@example.com'), 'beach_100%.jpg');
  addFile(idOf('owner@example.com'), 'report.pdf', 'document', 5000);
  addFile(idOf('mom@example.com'), 'garden.jpg');
});

afterAll(() => {
  closeDatabase?.();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('ADMIN_EMAILS promotes on login (case-insensitive), others stay members', async () => {
  const o = await request(app).get('/api/v1/auth/whoami').set(owner).expect(200);
  expect(o.body.user.role).toBe('admin');
  expect(o.body.user.createdAt).toMatch(ISO);
  const m = await request(app).get('/api/v1/auth/whoami').set(member).expect(200);
  expect(m.body.user.role).toBe('user');
});

test('family list is open to members and hides emails', async () => {
  const res = await request(app).get('/api/v1/users/family').set(member).expect(200);
  expect(res.body.members).toHaveLength(2);
  const me = res.body.members.find((x) => x.name === 'Manuel Siju');
  expect(me).toEqual({ id: expect.any(Number), name: 'Manuel Siju', fileCount: 2, initials: 'MS' });
  expect(JSON.stringify(res.body)).not.toContain('@');
});

test('search escapes LIKE wildcards, filters and whitelists sort', async () => {
  const pct = await request(app).get('/api/v1/files/search').query({ q: '%' }).set(member).expect(200);
  expect(pct.body.files.map((f) => f.originalName)).toEqual(['beach_100%.jpg']);
  expect(pct.body.files[0].uploadedAt).toMatch(ISO);

  const docs = await request(app).get('/api/v1/files/search').query({ type: 'document' }).set(member).expect(200);
  expect(docs.body.total).toBe(1);

  const mine = await request(app).get('/api/v1/files/search').query({ owner: 'me' }).set(member).expect(200);
  expect(mine.body.files.map((f) => f.originalName)).toEqual(['garden.jpg']);

  const byName = await request(app).get('/api/v1/files/search').query({ sort: 'name' }).set(member).expect(200);
  expect(byName.body.files.map((f) => f.originalName)).toEqual(['beach_100%.jpg', 'garden.jpg', 'report.pdf']);

  await request(app).get('/api/v1/files/search').query({ sort: 'size; DROP TABLE files' }).set(member).expect(200);
  await request(app).get('/api/v1/files/search').query({ type: 'exe' }).set(member).expect(400);
  await request(app).get('/api/v1/files/search').query({ from: 'yesterday' }).set(member).expect(400);
});

test('family stash filters by member', async () => {
  const res = await request(app).get('/api/v1/files/family-stash')
    .query({ uploadedBy: idOf('mom@example.com') }).set(owner).expect(200);
  expect(res.body.files.map((f) => f.originalName)).toEqual(['garden.jpg']);
  expect(res.body.total).toBe(1);
});

test('activity: admin sees everyone with filters, members only themselves', async () => {
  const all = await request(app).get('/api/v1/activity').set(owner).expect(200);
  expect(all.body.total).toBe(3);
  expect(all.body.items[0].timestamp).toMatch(ISO);
  expect(all.body.items[0].actor.email).toContain('@');

  const momOnly = await request(app).get('/api/v1/activity')
    .query({ member: idOf('mom@example.com') }).set(owner).expect(200);
  expect(momOnly.body.items.map((i) => i.file.name)).toEqual(['garden.jpg']);

  const q = await request(app).get('/api/v1/activity').query({ q: 'report', days: 7 }).set(owner).expect(200);
  expect(q.body.items[0].file).toMatchObject({ name: 'report.pdf', sizeBytes: 5000, fileType: 'document' });

  const asMember = await request(app).get('/api/v1/activity')
    .query({ member: idOf('owner@example.com') }).set(member).expect(200);
  expect(asMember.body.items.map((i) => i.file.name)).toEqual(['garden.jpg']);
  expect(asMember.body.items[0].actor.email).toBeUndefined();

  await request(app).get('/api/v1/activity').query({ action: 'hack' }).set(owner).expect(400);
});

test('members can rename themselves within limits', async () => {
  const res = await request(app).patch('/api/v1/auth/me').set(member).send({ name: '  Mummy ' }).expect(200);
  expect(res.body.user.name).toBe('Mummy');
  await request(app).patch('/api/v1/auth/me').set(member).send({ name: '   ' }).expect(400);
  await request(app).patch('/api/v1/auth/me').set(member).send({ name: 'x'.repeat(51) }).expect(400);
});

test('list accepts a comma list of types and rejects unknown ones', async () => {
  const res = await request(app).get('/api/v1/files').query({ type: 'photo,video' }).set(owner).expect(200);
  expect(res.body.files.every((f) => ['photo', 'video'].includes(f.fileType))).toBe(true);
  expect(res.body.total).toBe(2);
  await request(app).get('/api/v1/files').query({ type: 'photo,exe' }).set(owner).expect(400);
});

test('search finds files by uploader name and by a named face, case-insensitively', async () => {
  const byUploader = await request(app).get('/api/v1/files/search').query({ q: 'MUMMY' }).set(owner).expect(200);
  expect(byUploader.body.files.map((f) => f.originalName)).toContain('garden.jpg');

  const beach = getDb().prepare("SELECT id FROM files WHERE original_name = 'beach_100%.jpg'").get().id;
  getDb().prepare("INSERT INTO faces (file_id, person_id, bounding_box, embedding, confidence) VALUES (?, 9, '{}', '[]', 0.9)").run(beach);
  getDb().prepare("INSERT INTO people (person_id, name) VALUES (9, 'Grandma')").run();
  const byFace = await request(app).get('/api/v1/files/search').query({ q: 'grandma' }).set(member).expect(200);
  expect(byFace.body.files.map((f) => f.originalName)).toEqual(['beach_100%.jpg']);
  expect(byFace.body.total).toBe(1);
});

test('search time bounds are exact times, not UTC calendar days', async () => {
  const id = getDb().prepare("SELECT id FROM files WHERE original_name = 'garden.jpg'").get().id;
  getDb().prepare("UPDATE files SET uploaded_at = '2026-10-12 20:00:00' WHERE id = ?").run(id); // 01:30 on the 13th in India
  const istMidnight = '2026-10-12T18:30:00.000Z'; // start of 13 Oct in IST
  const res = await request(app).get('/api/v1/files/search').query({ from: istMidnight, q: 'garden' }).set(member).expect(200);
  expect(res.body.total).toBe(1);
  const before = await request(app).get('/api/v1/files/search').query({ to: istMidnight, q: 'garden' }).set(member).expect(200);
  expect(before.body.total).toBe(0);
});
