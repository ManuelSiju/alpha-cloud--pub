'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-bin-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'admin@example.com';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const Face = require('../src/models/Face');
const { purgeExpired } = require('../src/services/trash');

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const kid = { 'Tailscale-User-Login': 'kid@example.com', 'Tailscale-User-Name': 'Kid' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
let n = 0;

function addFile(owner, { withThumb = true } = {}) {
  n++;
  const filePath = path.join(tmp, `f${n}.jpg`);
  const thumbPath = path.join(tmp, `t${n}.jpg`);
  fs.writeFileSync(filePath, 'photo');
  if (withThumb) fs.writeFileSync(thumbPath, 'thumb');
  return getDb().prepare(
    `INSERT INTO files (filename, original_name, file_path, file_type, uploaded_by, thumbnail_path, size_bytes)
     VALUES (?, ?, ?, 'photo', ?, ?, 5)`,
  ).run(`f${n}.jpg`, `f${n}.jpg`, filePath, idOf(owner), withThumb ? thumbPath : null).lastInsertRowid;
}
const files = (h) => ({
  get: (u) => request(app).get(`/api/v1/files${u}`).set(h),
  post: (u) => request(app).post(`/api/v1/files${u}`).set(h),
  del: (u) => request(app).delete(`/api/v1/files${u}`).set(h),
});

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use(errorHandler);
  for (const h of [admin, mom, kid]) await files(h).get('/recent').expect(200);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('deleting moves a file to the bin; it disappears from the family but stays on disk', async () => {
  const id = addFile('mom@example.com');
  const res = await files(mom).del(`/${id}`).expect(200);
  expect(res.body).toMatchObject({ inRecycleBin: true, keepDays: 30 });
  await files(mom).get(`/${id}`).expect(404);
  const stash = await files(kid).get('/family-stash').expect(200);
  expect(stash.body.files.some((f) => f.id === id)).toBe(false);
  const row = getDb().prepare('SELECT file_path, deleted_by FROM files WHERE id = ?').get(id);
  expect(fs.existsSync(row.file_path)).toBe(true);
  expect(row.deleted_by).toBe(idOf('mom@example.com'));

  const bin = await files(mom).get('/trash').expect(200);
  expect(bin.body.files).toEqual([
    expect.objectContaining({ id, deletedByName: 'Mom', daysLeft: 30 }),
  ]);
  expect(bin.body.files[0].deletedAt).toMatch(/Z$/);
});

test('members see only their own deleted files; admins see everything', async () => {
  const kidFile = addFile('kid@example.com');
  await files(kid).del(`/${kidFile}`).expect(200);
  const momBin = (await files(mom).get('/trash')).body.files.map((f) => f.id);
  const kidBin = (await files(kid).get('/trash')).body.files.map((f) => f.id);
  const adminBin = (await files(admin).get('/trash')).body.files.map((f) => f.id);
  expect(momBin).not.toContain(kidFile);
  expect(kidBin).toEqual([kidFile]);
  expect(adminBin).toEqual(expect.arrayContaining([kidFile, ...momBin]));
});

test('restore brings a file back exactly where it was', async () => {
  const id = addFile('mom@example.com');
  await files(mom).del(`/${id}`).expect(200);
  await files(kid).post(`/${id}/restore`).expect(403); // not theirs
  await files(mom).post(`/${id}/restore`).expect(200);
  await files(kid).get(`/${id}`).expect(200);
  expect((await files(mom).get('/trash')).body.files.some((f) => f.id === id)).toBe(false);
  await files(mom).post(`/${id}/restore`).expect(404); // not in the bin any more
});

test('thumbnails of binned files show only to whoever can restore them', async () => {
  const id = addFile('mom@example.com');
  await files(mom).del(`/${id}`).expect(200);
  await files(mom).get(`/${id}/thumbnail`).expect(200);
  await files(admin).get(`/${id}/thumbnail`).expect(200);
  await files(kid).get(`/${id}/thumbnail`).expect(404);
});

test('delete forever removes the file, its thumbnail and its faces', async () => {
  const id = addFile('mom@example.com');
  const faceId = Face.create({ fileId: id, personId: 77, boundingBox: {}, embedding: [0], confidence: 0.9 });
  const row = getDb().prepare('SELECT file_path, thumbnail_path FROM files WHERE id = ?').get(id);
  await files(mom).post(`/${id}/restore`).expect(404); // can't restore what isn't binned
  await files(mom).del(`/${id}/permanent`).expect(404); // must be in the bin first
  await files(mom).del(`/${id}`).expect(200);
  await files(kid).del(`/${id}/permanent`).expect(403);
  await files(mom).del(`/${id}/permanent`).expect(200);
  await new Promise((r) => setTimeout(r, 50));
  expect(getDb().prepare('SELECT 1 FROM files WHERE id = ?').get(id)).toBeUndefined();
  expect(getDb().prepare('SELECT 1 FROM faces WHERE id = ?').get(faceId)).toBeUndefined();
  expect(fs.existsSync(row.file_path)).toBe(false);
  expect(fs.existsSync(row.thumbnail_path)).toBe(false);
});

test('emptying the bin only empties your own (everything for admins)', async () => {
  const kidFile = addFile('kid@example.com');
  const momFile = addFile('mom@example.com');
  await files(kid).del(`/${kidFile}`).expect(200);
  await files(mom).del(`/${momFile}`).expect(200);
  const r = await files(kid).post('/trash/empty').expect(200);
  expect(r.body.removed).toBeGreaterThanOrEqual(1);
  expect((await files(kid).get('/trash')).body.total).toBe(0);
  expect((await files(mom).get('/trash')).body.files.some((f) => f.id === momFile)).toBe(true);
  await files(admin).post('/trash/empty').expect(200);
  expect((await files(admin).get('/trash')).body.total).toBe(0);
});

test('files are removed for good after 30 days in the bin, not before', async () => {
  const fresh = addFile('mom@example.com');
  const old = addFile('mom@example.com');
  await files(mom).del(`/${fresh}`).expect(200);
  await files(mom).del(`/${old}`).expect(200);
  getDb().prepare("UPDATE files SET deleted_at = datetime('now', '-31 days') WHERE id = ?").run(old);
  expect(purgeExpired()).toBe(1);
  expect(getDb().prepare('SELECT 1 FROM files WHERE id = ?').get(old)).toBeUndefined();
  expect(getDb().prepare('SELECT 1 FROM files WHERE id = ?').get(fresh)).toBeDefined();
});
