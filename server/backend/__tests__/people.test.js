'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-people-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'dad@example.com';
process.env.FACE_RECOGNITION = 'false';

const express = require('express');
const request = require('supertest');
const sharp = require('sharp');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const Face = require('../src/models/Face');
const queue = require('../src/services/jobQueue');

let app;
const dad = { 'Tailscale-User-Login': 'dad@example.com', 'Tailscale-User-Name': 'Dad' };
const kid = { 'Tailscale-User-Login': 'kid@example.com', 'Tailscale-User-Name': 'Kid' };
let n = 0;

function photo(deleted = 0) {
  const p = path.join(tmp, `p${++n}.jpg`);
  return getDb().prepare(
    `INSERT INTO files (filename, original_name, file_path, file_type, uploaded_by, is_deleted)
     VALUES (?, ?, ?, 'photo', 1, ?)`,
  ).run(`p${n}.jpg`, `p${n}.jpg`, p, deleted).lastInsertRowid;
}
const face = (fileId, personId, confidence = 0.9, box = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }) =>
  Face.create({ fileId, personId, boundingBox: box, embedding: [0, 0, 0], confidence });
function personWithPhotos(personId, count) {
  for (let i = 0; i < count; i++) face(photo(), personId);
}
const api = (h) => ({
  get: (u) => request(app).get(`/api/v1/photos${u}`).set(h),
  patch: (u, b) => request(app).patch(`/api/v1/photos${u}`).set(h).send(b),
  post: (u, b) => request(app).post(`/api/v1/photos${u}`).set(h).send(b),
  del: (u) => request(app).delete(`/api/v1/photos${u}`).set(h),
});

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/photos', require('../src/routes/photos'));
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use(errorHandler);
  await request(app).get('/api/v1/photos/people').set(dad).expect(200); // creates Dad (admin)
  await request(app).get('/api/v1/photos/people').set(kid).expect(200); // creates Kid

  personWithPhotos(1, 5); // frequent, unnamed  -> "Who is this?"
  personWithPhotos(2, 3); // will be named
  personWithPhotos(3, 1); // seen once (a stranger)
  getDb().prepare("INSERT INTO people (person_id, name) VALUES (2, 'Mom')").run();
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('main list: named first, then frequent; strangers wait behind "more"', async () => {
  const main = (await api(kid).get('/people').expect(200)).body;
  expect(main.people.map((p) => [p.personId, p.name])).toEqual([[2, 'Mom'], [1, null]]);
  expect(main.counts).toEqual({ main: 2, more: 1, hidden: 0 });
  const more = (await api(kid).get('/people?view=more').expect(200)).body.people;
  expect(more.map((p) => p.personId)).toEqual([3]);
});

test('"Who is this?" suggests frequent unnamed people only', async () => {
  const res = await api(kid).get('/people/suggestions').expect(200);
  expect(res.body.people.map((p) => p.personId)).toEqual([1]);
});

test('naming, hiding and un-hiding a person', async () => {
  await api(kid).patch('/people/1', { name: '  Grandpa  ' }).expect(200);
  let p = (await api(kid).get('/people/1').expect(200)).body.person;
  expect(p.name).toBe('Grandpa');
  expect((await api(kid).get('/people/suggestions')).body.people).toEqual([]);

  await api(kid).patch('/people/3', { hidden: true }).expect(200);
  expect((await api(kid).get('/people?view=more')).body.people).toEqual([]);
  expect((await api(kid).get('/people?view=hidden')).body.people.map((x) => x.personId)).toEqual([3]);
  await api(kid).patch('/people/3', { hidden: false }).expect(200);

  // Blank name clears it.
  await api(kid).patch('/people/1', { name: '' }).expect(200);
  p = (await api(kid).get('/people/1')).body.person;
  expect(p.name).toBeNull();
  await api(kid).patch('/people/1', { name: 'Grandpa' }).expect(200);
});

test('"This is me": one person per account, and nobody can take someone else\'s', async () => {
  let res = await api(kid).patch('/people/2', { isMe: true }).expect(200);
  expect(res.body.person).toMatchObject({ isMe: true, name: 'Mom' });
  // Kid moves "me" to another person: the first link is released.
  res = await api(kid).patch('/people/1', { isMe: true }).expect(200);
  expect(res.body.person.isMe).toBe(true);
  expect((await api(kid).get('/people/2')).body.person.linked).toBe(false);
  // Dad can't claim a person linked to Kid...
  await api(dad).patch('/people/1', { isMe: true }).expect(409);
  // ...a member can't unlink someone else's, an admin can.
  const other = { 'Tailscale-User-Login': 'aunt@example.com', 'Tailscale-User-Name': 'Aunt' };
  await api(other).patch('/people/1', { isMe: false }).expect(403);
  await api(dad).patch('/people/1', { isMe: false }).expect(200);
});

test('merging two groups of the same person keeps all photos and the name', async () => {
  personWithPhotos(10, 2);
  personWithPhotos(11, 2);
  getDb().prepare("INSERT INTO people (person_id, name) VALUES (11, 'Aunty')").run();
  const res = await api(kid).post('/people/10/merge', { into: 11 }).expect(200);
  expect(res.body.person).toMatchObject({ personId: 11, name: 'Aunty', photoCount: 4 });
  await api(kid).get('/people/10').expect(404);
  await api(kid).post('/people/11/merge', { into: 11 }).expect(400);
  await api(kid).post('/people/11/merge', { into: 999 }).expect(404);
});

test('"Not this person" takes one photo out of the group', async () => {
  const before = (await api(kid).get('/people/11')).body;
  const wrong = before.photos[0];
  await api(kid).del(`/faces/${wrong.faceId}/person`).expect(200);
  const after = (await api(kid).get('/people/11')).body;
  expect(after.total).toBe(before.total - 1);
  expect(after.photos.some((p) => p.faceId === wrong.faceId)).toBe(false);
  // The removed face no longer influences future matching.
  expect(Face.getAllEmbeddings().some((f) => f.id === wrong.faceId)).toBe(false);
});

test('face close-ups are cropped once and cached', async () => {
  const file = photo();
  const p = getDb().prepare('SELECT file_path FROM files WHERE id = ?').get(file).file_path;
  await sharp({ create: { width: 400, height: 300, channels: 3, background: '#88aacc' } }).jpeg().toFile(p);
  const id = face(file, 20, 0.99, { x: 0.4, y: 0.3, width: 0.2, height: 0.3 });
  const res = await api(kid).get(`/faces/${id}/crop`).expect(200);
  expect(res.headers['content-type']).toMatch(/image\/jpeg/);
  const meta = await sharp(res.body).metadata();
  expect([meta.width, meta.height]).toEqual([192, 192]);
  expect(fs.existsSync(path.join(process.env.STORAGE_HOT, 'thumbnails', 'faces', `face_${id}.jpg`))).toBe(true);
  // Old absolute boxes fall back to the photo thumbnail.
  const legacy = face(file, 20, 0.5, { x: 120, y: 40, width: 80, height: 90 });
  await api(kid).get(`/faces/${legacy}/crop`).expect(302);
});

test('rescan is admin-only and queues unscanned photos behind new uploads', async () => {
  await api(kid).post('/rescan').expect(403);
  const res = await api(dad).post('/rescan').expect(200);
  expect(res.body.queued).toBeGreaterThan(0);
  queue.enqueue('process_file', { fileId: 1 }); // a new upload arrives afterwards
  const next = queue.claimNext();
  expect(next.type).toBe('process_file'); // runs before the rescan backlog
});

test('search finds photos by a named person but not by hidden ones', async () => {
  getDb().prepare("INSERT OR IGNORE INTO people (person_id) VALUES (3)").run();
  getDb().prepare("UPDATE people SET name = 'Stranger', hidden = 1 WHERE person_id = 3").run();
  const named = await request(app).get('/api/v1/files/search').query({ q: 'aunty' }).set(kid).expect(200);
  expect(named.body.total).toBe(3);
  const hidden = await request(app).get('/api/v1/files/search').query({ q: 'stranger' }).set(kid).expect(200);
  expect(hidden.body.total).toBe(0);
});

test('scan_faces runs once per photo and marks it scanned', async () => {
  const { scanFaces } = require('../src/services/fileProcessing');
  const fileId = photo();
  fs.writeFileSync(getDb().prepare('SELECT file_path FROM files WHERE id = ?').get(fileId).file_path, 'x');
  // Face recognition is off in tests, so nothing is detected and it isn't marked.
  await scanFaces({ fileId });
  expect(JSON.parse(getDb().prepare('SELECT metadata FROM files WHERE id = ?').get(fileId).metadata).facesScanned).toBeUndefined();
  // A photo whose faces were already stored (interrupted run) is just marked.
  face(fileId, 30);
  await scanFaces({ fileId });
  expect(JSON.parse(getDb().prepare('SELECT metadata FROM files WHERE id = ?').get(fileId).metadata).facesScanned).toBe(true);
});
