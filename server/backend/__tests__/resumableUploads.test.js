'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-tus-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.MAX_UPLOAD_SIZE_MB = '1';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const uploads = require('../src/routes/uploads');

let app;
const user = { 'Tailscale-User-Login': 'tus@example.com', 'Tailscale-User-Name': 'Tus', 'Tus-Resumable': '1.0.0' };
const other = { 'Tailscale-User-Login': 'other@example.com', 'Tailscale-User-Name': 'Other', 'Tus-Resumable': '1.0.0' };
const b64 = (s) => Buffer.from(s).toString('base64');
const meta = (o) => Object.entries(o).map(([k, v]) => `${k} ${b64(v)}`).join(',');
const BODY = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'); // 36 bytes

function create(headers, { length = BODY.length, metadata = { filename: 'clip.mp4', filetype: 'video/mp4' } } = {}) {
  return request(app).post('/api/v1/uploads').set(headers)
    .set('Upload-Length', String(length)).set('Upload-Metadata', meta(metadata));
}
function patch(loc, offset, data, headers = user) {
  return request(app).patch(loc).set(headers)
    .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', String(offset)).send(data);
}

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use('/api/v1/uploads', uploads);
  app.use(errorHandler);
});

afterAll(() => {
  closeDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('advertises tus support', async () => {
  const res = await request(app).options('/api/v1/uploads').expect(204);
  expect(res.headers['tus-version']).toBe('1.0.0');
  expect(res.headers['tus-extension']).toContain('creation');
  expect(res.headers['tus-max-size']).toBe(String(1024 * 1024));
});

test('uploads in pieces and registers the file when the last byte arrives', async () => {
  const created = await create(user).expect(201);
  const loc = created.headers.location;
  expect(loc).toMatch(/^\/api\/v1\/uploads\/[0-9a-f]{32}$/);

  const first = await patch(loc, 0, BODY.subarray(0, 10)).expect(204);
  expect(first.headers['upload-offset']).toBe('10');
  expect(first.headers['x-file-id']).toBeUndefined();

  const head = await request(app).head(loc).set(user).expect(200);
  expect(head.headers['upload-offset']).toBe('10');
  expect(head.headers['upload-length']).toBe(String(BODY.length));

  const last = await patch(loc, 10, BODY.subarray(10)).expect(204);
  expect(last.headers['upload-offset']).toBe(String(BODY.length));
  const fileId = Number(last.headers['x-file-id']);
  const row = getDb().prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  expect(row).toMatchObject({ original_name: 'clip.mp4', file_type: 'video', size_bytes: BODY.length });
  expect(fs.readFileSync(row.file_path)).toEqual(BODY);
  expect(getDb().prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'process_file'").get().n).toBe(1);
});

test('rejects a piece sent for the wrong position and reports the right one', async () => {
  const loc = (await create(user).expect(201)).headers.location;
  await patch(loc, 0, BODY.subarray(0, 5)).expect(204);
  const res = await patch(loc, 0, BODY.subarray(0, 5)).expect(409);
  expect(res.headers['upload-offset']).toBe('5');
});

test('keeps the bytes of a cut-off piece so the upload resumes from there', async () => {
  const loc = (await create(user).expect(201)).headers.location;
  const server = app.listen(0);
  const { port } = server.address();
  await new Promise((resolve) => {
    const req = http.request({
      port, path: loc, method: 'PATCH',
      headers: {
        ...user,
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Offset': '0',
        'Content-Length': String(BODY.length),
      },
    });
    req.on('error', () => resolve());
    req.write(BODY.subarray(0, 20));
    setTimeout(() => { req.destroy(); resolve(); }, 100);
  });
  await new Promise((r) => setTimeout(r, 100));
  server.close();

  const head = await request(app).head(loc).set(user).expect(200);
  expect(Number(head.headers['upload-offset'])).toBe(20);
  const done = await patch(loc, 20, BODY.subarray(20)).expect(204);
  const row = getDb().prepare('SELECT file_path FROM files WHERE id = ?').get(Number(done.headers['x-file-id']));
  expect(fs.readFileSync(row.file_path)).toEqual(BODY);
});

test('the same upload key continues the same upload, even after it finished', async () => {
  const key = 'phone-queue-id-42';
  const a = await create(user, { metadata: { filename: 'a.jpg', filetype: 'image/jpeg', uploadKey: key } }).expect(201);
  const b = await create(user, { metadata: { filename: 'a.jpg', filetype: 'image/jpeg', uploadKey: key } }).expect(201);
  expect(b.headers.location).toBe(a.headers.location);

  await patch(a.headers.location, 0, BODY).expect(204);
  getDb().prepare('DELETE FROM upload_sessions').run(); // pretend old sessions were cleaned up

  const again = await create(user, { metadata: { filename: 'a.jpg', filetype: 'image/jpeg', uploadKey: key } }).expect(201);
  const head = await request(app).head(again.headers.location).set(user).expect(200);
  expect(head.headers['upload-offset']).toBe(String(BODY.length));
  expect(getDb().prepare('SELECT COUNT(*) AS n FROM files WHERE upload_key = ?').get(key).n).toBe(1);
});

test('other people cannot see or write to your upload', async () => {
  const loc = (await create(user).expect(201)).headers.location;
  await request(app).head(loc).set(other).expect(404);
  await patch(loc, 0, BODY, other).expect(404);
});

test('refuses too-large, unknown-type and over-long uploads', async () => {
  await create(user, { length: 2 * 1024 * 1024 }).expect(413);
  await create(user, { metadata: { filename: 'evil.exe', filetype: 'application/x-msdownload' } }).expect(400);
  const loc = (await create(user, { length: 4 }).expect(201)).headers.location;
  await patch(loc, 0, BODY).expect(413);
  const head = await request(app).head(loc).set(user).expect(200);
  expect(head.headers['upload-offset']).toBe('4');
});

test('cancelling deletes the partial file', async () => {
  const loc = (await create(user).expect(201)).headers.location;
  await patch(loc, 0, BODY.subarray(0, 8)).expect(204);
  const temp = getDb().prepare('SELECT temp_path FROM upload_sessions WHERE id = ?').get(loc.split('/').pop()).temp_path;
  await request(app).delete(loc).set(user).expect(204);
  await new Promise((r) => setTimeout(r, 50));
  expect(fs.existsSync(temp)).toBe(false);
  await request(app).head(loc).set(user).expect(404);
});

test('stale unfinished uploads are cleaned up', async () => {
  const loc = (await create(user).expect(201)).headers.location;
  getDb().prepare("UPDATE upload_sessions SET updated_at = datetime('now', '-8 days') WHERE id = ?").run(loc.split('/').pop());
  expect(uploads.pruneStaleUploads(7)).toBeGreaterThanOrEqual(1);
  await request(app).head(loc).set(user).expect(404);
});

test('parses tus metadata', () => {
  expect(uploads.parseMetadata(`filename ${b64('my photo.jpg')},empty`)).toEqual({ filename: 'my photo.jpg', empty: '' });
});
