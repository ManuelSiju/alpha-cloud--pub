'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-sec-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const security = require('../src/middleware/security');

let app;
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;

function addFile(name, mime, type, data) {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, data);
  return getDb().prepare(`INSERT INTO files (filename, original_name, file_path, file_type, mime_type, uploaded_by, size_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(name, name, p, type, mime, idOf('mom@example.com'), data.length).lastInsertRowid;
}

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(security.blockCrossSite);
  app.use(express.json());
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use(errorHandler);
  await request(app).get('/api/v1/files/recent').set(mom).expect(200);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('a web page on a family device cannot use the API', () => {
  test('cross-site changes are refused; the app (no browser headers) is not affected', async () => {
    await request(app).post('/api/v1/files/trash/empty').set(mom)
      .set('Sec-Fetch-Site', 'cross-site').set('Origin', 'https://evil.example').expect(403);
    await request(app).post('/api/v1/files/trash/empty').set(mom).set('Origin', 'https://evil.example').expect(403);
    await request(app).post('/api/v1/files/trash/empty').set(mom).set('Origin', 'null').expect(403);
    await request(app).post('/api/v1/files/trash/empty').set(mom).expect(200);
  });

  test('cross-site reads by scripts and embeds are refused; opening a link is fine', async () => {
    await request(app).get('/api/v1/files').set(mom)
      .set('Sec-Fetch-Site', 'cross-site').set('Sec-Fetch-Mode', 'cors').set('Sec-Fetch-Dest', 'empty').expect(403);
    await request(app).get('/api/v1/files/recent').set(mom)
      .set('Sec-Fetch-Site', 'cross-site').set('Sec-Fetch-Mode', 'navigate').set('Sec-Fetch-Dest', 'document').expect(200);
    const res = await request(app).get('/api/v1/files').set(mom).set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('uploaded files never run in a browser', () => {
  test('SVG and HTML are downloads, never inline; photos and videos still play', async () => {
    const svg = addFile('x.svg', 'image/svg+xml', 'photo', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const html = addFile('x.html', 'text/html', 'document', '<script>alert(1)</script>');
    const jpg = addFile('x.jpg', 'image/jpeg', 'photo', 'jpeg-bytes');
    const mp4 = addFile('x.mp4', 'video/mp4', 'video', 'mp4-bytes');

    for (const id of [svg, html]) {
      const r = await request(app).get(`/api/v1/files/${id}/stream`).set(mom).expect(200);
      expect(r.headers['content-type']).toBe('application/octet-stream');
      expect(r.headers['content-disposition']).toMatch(/^attachment/);
      expect(r.headers['content-security-policy']).toContain('sandbox');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
    }
    await request(app).get(`/api/v1/files/${svg}/thumbnail`).set(mom).expect(404);

    const thumb = await request(app).get(`/api/v1/files/${jpg}/thumbnail`).set(mom).expect(200);
    expect(thumb.headers['content-type']).toMatch(/^image\/jpeg/);
    const video = await request(app).get(`/api/v1/files/${mp4}/stream`).set(mom).set('Range', 'bytes=0-3').expect(206);
    expect(video.headers['content-type']).toMatch(/^video\/mp4/);
    const dl = await request(app).get(`/api/v1/files/${jpg}/download`).set(mom).expect(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
  });
});

describe('identity headers only from tailscale serve', () => {
  const req = (addr) => ({ socket: { remoteAddress: addr } });
  afterEach(() => { delete process.env.TRUSTED_PROXY_IP; security._resetTrusted(); });

  test('loopback and the Docker gateway are trusted; other containers are not', () => {
    process.env.TRUSTED_PROXY_IP = '172.18.0.1';
    security._resetTrusted();
    expect(security.isTrustedSource(req('127.0.0.1'))).toBe(true);
    expect(security.isTrustedSource(req('::ffff:127.0.0.1'))).toBe(true);
    expect(security.isTrustedSource(req('::1'))).toBe(true);
    expect(security.isTrustedSource(req('::ffff:172.18.0.1'))).toBe(true);
    expect(security.isTrustedSource(req('172.18.0.3'))).toBe(false); // e.g. the qBittorrent container
    expect(security.isTrustedSource(req('192.168.1.20'))).toBe(false);
  });
});
