'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-folders-'));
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

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const kid = { 'Tailscale-User-Login': 'kid@example.com', 'Tailscale-User-Name': 'Kid' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
let n = 0;

function addFile(owner, type = 'photo') {
  n++;
  const filePath = path.join(tmp, `f${n}.bin`);
  fs.writeFileSync(filePath, 'data');
  return getDb().prepare(
    `INSERT INTO files (filename, original_name, file_path, file_type, uploaded_by, size_bytes)
     VALUES (?, ?, ?, ?, ?, 4)`,
  ).run(`f${n}.bin`, `file${n}.jpg`, filePath, type, idOf(owner)).lastInsertRowid;
}

const api = (h) => ({
  get: (u) => request(app).get(`/api/v1${u}`).set(h),
  post: (u, body) => request(app).post(`/api/v1${u}`).set(h).send(body),
  patch: (u, body) => request(app).patch(`/api/v1${u}`).set(h).send(body),
  del: (u) => request(app).delete(`/api/v1${u}`).set(h),
});

const b64 = (s) => Buffer.from(String(s)).toString('base64');
const tusMeta = (o) => Object.entries(o).map(([k, v]) => `${k} ${b64(v)}`).join(',');

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use('/api/v1/folders', require('../src/routes/folders'));
  app.use('/api/v1/uploads', require('../src/routes/uploads'));
  app.use(errorHandler);
  for (const h of [admin, mom, kid]) await api(h).get('/files/recent').expect(200);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('creates a folder; names are cleaned and must be unique per level', async () => {
  const res = await api(mom).post('/folders', { name: '  Goa   trip ' }).expect(201);
  expect(res.body.folder).toMatchObject({
    name: 'Goa trip', ownerName: 'Mom', parentId: null, fileCount: 0, folderCount: 0, coverFileIds: [],
  });
  expect(res.body.folder.createdAt).toMatch(/Z$/);

  const dup = await api(mom).post('/folders', { name: 'GOA TRIP' }).expect(409);
  expect(dup.body.code).toBe('FOLDER_EXISTS');
  // Another member may use the same name.
  await api(kid).post('/folders', { name: 'Goa trip' }).expect(201);

  await api(mom).post('/folders', { name: '   ' }).expect(400);
  await api(mom).post('/folders', { name: 'a/b' }).expect(400);
  await api(mom).post('/folders', { name: 'x'.repeat(61) }).expect(400);
});

test('My Stash lists your folders; the Family Stash lists everyone’s', async () => {
  const mine = (await api(mom).get('/folders').expect(200)).body.folders;
  expect(mine.every((f) => f.ownerName === 'Mom')).toBe(true);
  const family = (await api(mom).get('/folders?scope=family').expect(200)).body.folders;
  expect(family.map((f) => f.ownerName).sort()).toEqual(['Kid', 'Mom']);
  const kidOnly = (await api(mom).get(`/folders?scope=family&ownerId=${idOf('kid@example.com')}`)).body.folders;
  expect(kidOnly.map((f) => f.ownerName)).toEqual(['Kid']);
});

test('moving files into a folder shows them in it for the whole family, and not at the top', async () => {
  const folder = (await api(mom).post('/folders', { name: 'Birthday' }).expect(201)).body.folder;
  const a = addFile('mom@example.com');
  const b = addFile('mom@example.com', 'document');
  const loose = addFile('mom@example.com');

  const moved = await api(mom).post('/files/move', { fileIds: [a, b], folderId: folder.id }).expect(200);
  expect(moved.body.moved).toBe(2);

  const inside = (await api(kid).get(`/folders/${folder.id}/files`).expect(200)).body;
  expect(inside.files.map((f) => f.id).sort()).toEqual([a, b].sort());
  expect(inside.files[0].folderId).toBe(folder.id);
  const photosOnly = (await api(kid).get(`/folders/${folder.id}/files?type=photo`)).body.files;
  expect(photosOnly.map((f) => f.id)).toEqual([a]);

  const detail = (await api(kid).get(`/folders/${folder.id}`).expect(200)).body;
  expect(detail.folder).toMatchObject({ fileCount: 2, coverFileIds: [a] });
  expect(detail).toMatchObject({ canEdit: false, canManage: false, path: [{ id: folder.id, name: 'Birthday' }] });

  const root = (await api(kid).get('/files/family-stash?folder=root')).body.files.map((f) => f.id);
  expect(root).toContain(loose);
  expect(root).not.toContain(a);
  const everything = (await api(kid).get('/files/family-stash')).body.files.map((f) => f.id);
  expect(everything).toEqual(expect.arrayContaining([a, b, loose]));
  const myRoot = (await api(mom).get('/files?folder=root')).body.files.map((f) => f.id);
  expect(myRoot).toContain(loose);
  expect(myRoot).not.toContain(b);

  // Search finds files by their folder's name.
  const found = (await api(kid).get('/files/search?q=birthday')).body.files.map((f) => f.id);
  expect(found.sort()).toEqual([a, b].sort());

  // Back to the top.
  await api(mom).post('/files/move', { fileIds: [b], folderId: null }).expect(200);
  expect((await api(mom).get(`/folders/${folder.id}`)).body.folder.fileCount).toBe(1);
});

test('only your own files go into only your own folders, all or nothing', async () => {
  const momFolder = (await api(mom).post('/folders', { name: 'Private' }).expect(201)).body.folder;
  const kidFile = addFile('kid@example.com');
  const momFile = addFile('mom@example.com');

  await api(kid).post('/files/move', { fileIds: [kidFile], folderId: momFolder.id }).expect(403);
  await api(mom).post('/files/move', { fileIds: [momFile, kidFile], folderId: momFolder.id }).expect(403);
  expect(getDb().prepare('SELECT folder_id FROM files WHERE id = ?').get(momFile).folder_id).toBeNull();
  await api(mom).post('/files/move', { fileIds: [], folderId: momFolder.id }).expect(400);
  await api(mom).post('/files/move', { fileIds: [momFile], folderId: 999999 }).expect(404);
  // Admins don't get to file other people's uploads either.
  await api(admin).post('/files/move', { fileIds: [momFile], folderId: momFolder.id }).expect(403);
});

test('subfolders: breadcrumb, owner-only, depth limit', async () => {
  const top = (await api(mom).post('/folders', { name: 'Trips' })).body.folder;
  const mid = (await api(mom).post('/folders', { name: '2026', parentId: top.id }).expect(201)).body.folder;
  await api(kid).post('/folders', { name: 'Mine', parentId: top.id }).expect(403);

  const detail = (await api(mom).get(`/folders/${mid.id}`)).body;
  expect(detail.path.map((p) => p.name)).toEqual(['Trips', '2026']);
  expect(detail.canEdit).toBe(true);
  expect((await api(mom).get(`/folders?parentId=${top.id}`)).body.folders.map((f) => f.name)).toEqual(['2026']);
  expect((await api(mom).get(`/folders/${top.id}`)).body.folder.folderCount).toBe(1);
  // Top level lists only top-level folders.
  expect((await api(mom).get('/folders')).body.folders.some((f) => f.id === mid.id)).toBe(false);

  let parent = mid.id;
  for (let i = 3; i <= 5; i++) {
    parent = (await api(mom).post('/folders', { name: `L${i}`, parentId: parent }).expect(201)).body.folder.id;
  }
  await api(mom).post('/folders', { name: 'L6', parentId: parent }).expect(400);

  // The move picker gets every folder Mom owns, at any level, and nobody else's.
  const tree = (await api(mom).get('/folders?scope=tree').expect(200)).body.folders;
  expect(tree.map((f) => f.name)).toEqual(expect.arrayContaining(['Trips', '2026', 'L5']));
  expect(tree.every((f) => f.ownerName === 'Mom')).toBe(true);
});

test('rename and delete: owner or admin; files go to the Recycle Bin and restore to the top', async () => {
  const folder = (await api(mom).post('/folders', { name: 'Old' })).body.folder;
  const sub = (await api(mom).post('/folders', { name: 'Inner', parentId: folder.id })).body.folder;
  const a = addFile('mom@example.com');
  const b = addFile('mom@example.com');
  await api(mom).post('/files/move', { fileIds: [a], folderId: folder.id }).expect(200);
  await api(mom).post('/files/move', { fileIds: [b], folderId: sub.id }).expect(200);

  await api(kid).patch(`/folders/${folder.id}`, { name: 'Hacked' }).expect(403);
  const renamed = await api(mom).patch(`/folders/${folder.id}`, { name: 'Older' }).expect(200);
  expect(renamed.body.folder.name).toBe('Older');
  await api(admin).patch(`/folders/${folder.id}`, { name: 'Oldest' }).expect(200);

  await api(kid).del(`/folders/${folder.id}`).expect(403);
  const res = await api(mom).del(`/folders/${folder.id}`).expect(200);
  expect(res.body).toMatchObject({ folders: 2, files: 2, keepDays: 30 });
  await api(mom).get(`/folders/${folder.id}`).expect(404);
  await api(mom).get(`/folders/${sub.id}`).expect(404);

  const bin = (await api(mom).get('/files/trash')).body.files.map((f) => f.id);
  expect(bin).toEqual(expect.arrayContaining([a, b]));
  await api(mom).post(`/files/${a}/restore`).expect(200);
  const restored = (await api(mom).get(`/files/${a}`)).body.file;
  expect(restored.folderId).toBeNull();

  const other = (await api(kid).post('/folders', { name: 'Kid stuff' })).body.folder;
  await api(admin).del(`/folders/${other.id}`).expect(200);
});

test('uploads can go straight into your own folder', async () => {
  const folder = (await api(mom).post('/folders', { name: 'Scans' })).body.folder;
  const body = Buffer.from('%PDF-1.4 tiny');
  const created = await request(app).post('/api/v1/uploads').set(mom).set('Tus-Resumable', '1.0.0')
    .set('Upload-Length', String(body.length))
    .set('Upload-Metadata', tusMeta({ filename: 'scan.pdf', filetype: 'application/pdf', folderId: folder.id }))
    .expect(201);
  const done = await request(app).patch(created.headers.location).set(mom).set('Tus-Resumable', '1.0.0')
    .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', '0').send(body).expect(204);
  const fileId = Number(done.headers['x-file-id']);
  expect((await api(mom).get(`/files/${fileId}`)).body.file.folderId).toBe(folder.id);

  // Someone else's folder, or one that's gone: refused before any bytes are sent.
  await request(app).post('/api/v1/uploads').set(kid).set('Tus-Resumable', '1.0.0')
    .set('Upload-Length', '4')
    .set('Upload-Metadata', tusMeta({ filename: 'x.pdf', filetype: 'application/pdf', folderId: folder.id }))
    .expect(400);
});

test('a folder deleted mid-upload: the file lands at the top instead of failing', async () => {
  const folder = (await api(mom).post('/folders', { name: 'Vanishing' })).body.folder;
  const body = Buffer.from('%PDF-1.4 tiny');
  const created = await request(app).post('/api/v1/uploads').set(mom).set('Tus-Resumable', '1.0.0')
    .set('Upload-Length', String(body.length))
    .set('Upload-Metadata', tusMeta({ filename: 'late.pdf', filetype: 'application/pdf', folderId: folder.id }))
    .expect(201);
  await api(mom).del(`/folders/${folder.id}`).expect(200);
  const done = await request(app).patch(created.headers.location).set(mom).set('Tus-Resumable', '1.0.0')
    .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', '0').send(body).expect(204);
  const file = (await api(mom).get(`/files/${done.headers['x-file-id']}`)).body.file;
  expect(file.folderId).toBeNull();
});
