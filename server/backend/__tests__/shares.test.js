'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-shares-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.SHARE_SECRET = 'x'.repeat(64);
process.env.PUBLIC_SHARE_URL = 'https://server.example.ts.net:10000';

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const shareCrypto = require('../src/services/shareCrypto');
const shares = require('../src/services/shares');
const { createPublicApp, isLocalAddress, shortIp } = require('../src/publicServer');
const zlib = require('zlib');

let app;
let pub;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom Smith' };
const kid = { 'Tailscale-User-Login': 'kid@example.com', 'Tailscale-User-Name': 'Kid' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
let n = 0;

function addFile(owner, { type = 'photo', mime = 'image/jpeg', data = crypto.randomBytes(200_000), name } = {}) {
  n++;
  const filePath = path.join(tmp, `f${n}`);
  fs.writeFileSync(filePath, data);
  return getDb().prepare(
    `INSERT INTO files (filename, original_name, file_path, file_type, mime_type, uploaded_by, size_bytes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(`f${n}`, name || `photo${n}.jpg`, filePath, type, mime, idOf(owner), data.length).lastInsertRowid;
}
const pathOf = (id) => getDb().prepare('SELECT file_path FROM files WHERE id = ?').get(id).file_path;

const api = (h) => ({
  get: (u) => request(app).get(`/api/v1${u}`).set(h),
  post: (u, body) => request(app).post(`/api/v1${u}`).set(h).send(body),
  del: (u) => request(app).delete(`/api/v1${u}`).set(h),
});
const tokenOf = (url) => url.split('/s/')[1];
const cookieOf = (res) => (res.headers['set-cookie'] || [])[0]?.split(';')[0];
const unlock = (token, pin) => request(pub).post(`/s/${token}/unlock`).type('form').send({ pin });

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use('/api/v1/folders', require('../src/routes/folders'));
  app.use('/api/v1/shares', require('../src/routes/shares'));
  app.use('/api/v1/activity', require('../src/routes/activity'));
  app.use(errorHandler);
  pub = createPublicApp({ perMinute: 10_000, pinTries: 10_000, lookups: 10_000, localIsVisitor: true });
  for (const h of [admin, mom, kid]) await api(h).get('/files/recent').expect(200);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('encryption', () => {
  const key = crypto.randomBytes(32);

  test.each([0, 1, shareCrypto.CHUNK - 1, shareCrypto.CHUNK, shareCrypto.CHUNK + 1, 3 * shareCrypto.CHUNK + 17])(
    'round trip and ranges for %i bytes', async (size) => {
      const src = path.join(tmp, `plain-${size}`);
      const enc = path.join(tmp, `enc-${size}`);
      const data = crypto.randomBytes(size);
      fs.writeFileSync(src, data);
      const prefix = await shareCrypto.encryptFile(src, enc, key);
      expect(fs.statSync(enc).size).toBe(shareCrypto.encryptedSize(size));
      if (size > 32) expect(fs.readFileSync(enc).includes(data.subarray(0, 32))).toBe(false);

      const read = async (s, e) => Buffer.concat(await shareCrypto.decryptRange(enc, key, prefix, size, s, e).toArray());
      expect((await read(0, size - 1)).equals(data)).toBe(true);
      if (size > 10) {
        const s = Math.floor(size / 3);
        const e = Math.min(size - 1, s + shareCrypto.CHUNK + 5);
        expect((await read(s, e)).equals(data.subarray(s, e + 1))).toBe(true);
      }
    });

  test('a changed byte, a wrong key or a cut-off copy fails to decrypt', async () => {
    const size = 2 * shareCrypto.CHUNK + 100;
    const src = path.join(tmp, 'tamper-plain');
    const enc = path.join(tmp, 'tamper-enc');
    fs.writeFileSync(src, crypto.randomBytes(size));
    const prefix = await shareCrypto.encryptFile(src, enc, key);
    const drain = (k, p = enc) => shareCrypto.decryptRange(p, k, prefix, size).toArray();

    await expect(drain(crypto.randomBytes(32))).rejects.toThrow();
    const bytes = fs.readFileSync(enc);
    bytes[shareCrypto.CHUNK + 40] ^= 1;
    fs.writeFileSync(path.join(tmp, 'flipped'), bytes);
    await expect(drain(key, path.join(tmp, 'flipped'))).rejects.toThrow();
    fs.writeFileSync(path.join(tmp, 'short'), fs.readFileSync(enc).subarray(0, shareCrypto.CHUNK + 16));
    await expect(drain(key, path.join(tmp, 'short'))).rejects.toThrow();
  });

  test('the PIN unwraps the key only with the right PIN and link', async () => {
    const aad = Buffer.from('link-a');
    const s = await shareCrypto.newLinkSecrets(aad);
    expect(s.pin).toMatch(/^\d{6}$/);
    const stored = { salt: s.salt, verifier: s.verifier, wrappedKey: s.wrappedKey };
    expect((await shareCrypto.unlock(s.pin, stored, aad)).equals(s.dataKey)).toBe(true);
    const wrong = String((Number(s.pin) + 1) % 1_000_000).padStart(6, '0');
    expect(await shareCrypto.unlock(wrong, stored, aad)).toBeNull();
    expect(await shareCrypto.unlock(s.pin, stored, Buffer.from('link-b'))).toBeNull();
    expect(await shareCrypto.unlock('12345', stored, aad)).toBeNull();
  });

  test('sessions are bound to one link and expire', () => {
    const k = crypto.randomBytes(32);
    const v = shareCrypto.makeSession(7, k, Date.now() + 60_000);
    expect(shareCrypto.readSession(v, 7).equals(k)).toBe(true);
    expect(shareCrypto.readSession(v, 8)).toBeNull();
    expect(shareCrypto.readSession(v, 7, Date.now() + 120_000)).toBeNull();
    expect(shareCrypto.readSession(`${v.slice(0, -2)}AA`, 7)).toBeNull();
    expect(shareCrypto.readSession('garbage', 7)).toBeNull();
  });
});

describe('making links', () => {
  test('members link their own files; admins link anyone’s; durations are capped at 2 hours', async () => {
    const momFile = addFile('mom@example.com');
    const kidFile = addFile('kid@example.com');

    const res = await api(mom).post('/shares', { fileIds: [momFile], minutes: 30 }).expect(201);
    expect(res.body.pin).toMatch(/^\d{6}$/);
    expect(res.body.url).toMatch(/^https:\/\/server\.example\.ts\.net:10000\/s\/[A-Za-z0-9_-]{43}$/);
    expect(res.body.share).toMatchObject({ status: 'active', minutes: 30, fileCount: 1, createdByName: 'Mom Smith' });
    const left = Date.parse(res.body.share.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29 * 60_000);
    expect(left).toBeLessThanOrEqual(30 * 60_000);
    // Neither the PIN nor the link token is stored.
    const row = getDb().prepare('SELECT * FROM shares WHERE id = ?').get(res.body.share.id);
    expect(JSON.stringify(row)).not.toContain(res.body.pin);
    expect(row.token_hash).not.toBe(tokenOf(res.body.url));

    await api(mom).post('/shares', { fileIds: [kidFile], minutes: 30 }).expect(403);
    await api(admin).post('/shares', { fileIds: [kidFile], minutes: 15 }).expect(201);
    for (const minutes of [0, 10, 121, 240, 1440, 'x']) {
      await api(mom).post('/shares', { fileIds: [momFile], minutes }).expect(400);
    }
    await api(mom).post('/shares', { fileIds: [], minutes: 15 }).expect(400);
  });

  test('a folder link holds its files and subfolders; only the owner or an admin can make it', async () => {
    const top = (await api(mom).post('/folders', { name: 'Goa' })).body.folder;
    const sub = (await api(mom).post('/folders', { name: 'Day 1', parentId: top.id })).body.folder;
    const a = addFile('mom@example.com', { name: 'beach.jpg' });
    const b = addFile('mom@example.com', { name: 'boat.jpg' });
    await api(mom).post('/files/move', { fileIds: [a], folderId: top.id });
    await api(mom).post('/files/move', { fileIds: [b], folderId: sub.id });

    await api(kid).post('/shares', { folderId: top.id, minutes: 60 }).expect(403);
    const res = await api(mom).post('/shares', { folderId: top.id, minutes: 60 }).expect(201);
    expect(res.body.share).toMatchObject({ kind: 'folder', title: 'Goa', fileCount: 2 });
    const names = getDb().prepare('SELECT name FROM share_files WHERE share_id = ? ORDER BY name').all(res.body.share.id).map((r) => r.name);
    expect(names).toEqual(['Day 1 / boat.jpg', 'beach.jpg'].sort());
    await api(admin).post('/shares', { folderId: top.id, minutes: 60 }).expect(201);

    const empty = (await api(mom).post('/folders', { name: 'Empty' })).body.folder;
    await api(mom).post('/shares', { folderId: empty.id, minutes: 60 }).expect(400);
  });

  test('in production without SHARE_SECRET, links are simply off (the server still runs)', async () => {
    const saved = { env: process.env.NODE_ENV, secret: process.env.SHARE_SECRET };
    process.env.NODE_ENV = 'production';
    process.env.SHARE_SECRET = '';
    try {
      expect((await api(mom).get('/shares/config')).body.enabled).toBe(false);
      const res = await api(mom).post('/shares', { fileIds: [addFile('mom@example.com')], minutes: 15 }).expect(503);
      expect(res.body.error).toMatch(/SHARE_SECRET/);
    } finally {
      process.env.NODE_ENV = saved.env;
      process.env.SHARE_SECRET = saved.secret;
    }
  });

  test('without a public address the server says sharing is off', async () => {
    const saved = process.env.PUBLIC_SHARE_URL;
    delete process.env.PUBLIC_SHARE_URL;
    const res = await api(mom).post('/shares', { fileIds: [addFile('mom@example.com')], minutes: 15 }).expect(503);
    expect(res.body.code).toBe('SHARING_OFF');
    expect((await api(mom).get('/shares/config')).body.enabled).toBe(false);
    process.env.PUBLIC_SHARE_URL = saved;
  });
});

describe('opening links in a browser', () => {
  async function newLink(opts = {}) {
    const data = opts.data || crypto.randomBytes(150_000);
    const id = addFile('mom@example.com', { ...opts, data });
    const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
    return { ...res.body, token: tokenOf(res.body.url), data, fileId: id };
  }

  test('PIN first; the right PIN shows the files and streams them decrypted, with ranges', async () => {
    const link = await newLink({ name: 'secret-name.jpg' });
    const first = await request(pub).get(`/s/${link.token}`).expect(200);
    expect(first.text).toContain('Enter the 6-digit PIN');
    expect(first.text).not.toContain('secret-name'); // nothing about the files before the PIN
    expect(first.headers['content-security-policy']).toContain("default-src 'none'");
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(first.headers['x-robots-tag']).toContain('noindex');
    await request(pub).get(`/s/${link.token}/f/0`).expect(303);

    const ok = await unlock(link.token, link.pin).expect(303);
    const cookie = cookieOf(ok);
    expect(ok.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect(ok.headers['set-cookie'][0]).toMatch(/Secure/);
    expect(ok.headers['set-cookie'][0]).toMatch(/SameSite=Strict/);
    expect(ok.headers['set-cookie'][0]).toContain(`Path=/s/${link.token}`);

    const list = await request(pub).get(`/s/${link.token}`).set('Cookie', cookie).expect(200);
    expect(list.text).toContain('secret-name.jpg');
    expect(list.text).toContain('Shared by Mom');

    const file = await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie)
      .buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(200);
    expect(file.body.equals(link.data)).toBe(true);
    expect(file.headers['content-type']).toBe('image/jpeg');

    const part = await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie).set('Range', 'bytes=70000-70099')
      .buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(206);
    expect(part.headers['content-range']).toBe(`bytes 70000-70099/${link.data.length}`);
    expect(part.body.equals(link.data.subarray(70000, 70100))).toBe(true);
    await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie).set('Range', 'bytes=999999999-').expect(416);
    await request(pub).get(`/s/${link.token}/f/5`).set('Cookie', cookie).expect(404);
    await request(pub).get(`/s/${link.token}/f/-1`).set('Cookie', cookie).expect(404);
  });

  test('five wrong PINs lock the link for 30 minutes, even for the right PIN', async () => {
    const link = await newLink();
    const wrong = String((Number(link.pin) + 1) % 1_000_000).padStart(6, '0');
    for (let i = 4; i >= 1; i--) {
      const res = await unlock(link.token, wrong).expect(401);
      expect(res.text).toContain(`${i} ${i === 1 ? 'try' : 'tries'} left`);
    }
    await unlock(link.token, wrong).expect(429);
    const locked = await unlock(link.token, link.pin).expect(429);
    expect(locked.text).toContain('Too many wrong PINs');
    const row = getDb().prepare('SELECT locked_until_ms FROM shares WHERE id = ?').get(link.share.id);
    expect(row.locked_until_ms - Date.now()).toBeGreaterThan(29 * 60_000);

    // After the lock ends, the right PIN works again.
    getDb().prepare('UPDATE shares SET locked_until_ms = ? WHERE id = ?').run(Date.now() - 1, link.share.id);
    await unlock(link.token, link.pin).expect(303);
  });

  test('guesses sent all at once still only get five tries', async () => {
    const link = await newLink();
    const wrong = String((Number(link.pin) + 1) % 1_000_000).padStart(6, '0');
    const results = await Promise.all(Array.from({ length: 9 }, () => unlock(link.token, wrong)));
    expect(results.filter((r) => r.status === 401 || r.status === 429).length).toBe(9);
    expect(getDb().prepare('SELECT failed_attempts FROM shares WHERE id = ?').get(link.share.id).failed_attempts).toBe(5);
  });

  test('withdrawing stops the link at once, even for someone already in', async () => {
    const link = await newLink();
    const cookie = cookieOf(await unlock(link.token, link.pin).expect(303));
    await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie).expect(200);

    await api(kid).del(`/shares/${link.share.id}`).expect(403);
    const res = await api(mom).del(`/shares/${link.share.id}`).expect(200);
    expect(res.body.share.status).toBe('withdrawn');
    const gone = await request(pub).get(`/s/${link.token}`).set('Cookie', cookie).expect(410);
    expect(gone.text).toContain('withdrawn');
    await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie).expect(410);
    await unlock(link.token, link.pin).expect(410);
    // The encrypted copy is deleted.
    const dir = getDb().prepare('SELECT dir FROM shares WHERE id = ?').get(link.share.id).dir;
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(dir)).toBe(false);
  });

  test('admins see and withdraw anyone’s links, also from the Activity Log', async () => {
    const link = await newLink();
    const all = (await api(admin).get('/shares?scope=all')).body.shares;
    expect(all.some((s) => s.id === link.share.id)).toBe(true);
    const momOnly = (await api(kid).get('/shares?scope=all')).body.shares;
    expect(momOnly.some((s) => s.id === link.share.id)).toBe(false); // members: their own only

    const log = (await api(admin).get('/activity?action=share_create')).body.items;
    const entry = log.find((i) => i.share?.id === link.share.id);
    expect(entry.share).toMatchObject({ status: 'active', createdBy: idOf('mom@example.com') });
    await api(admin).del(`/shares/${entry.share.id}`).expect(200);
    const after = (await api(admin).get('/activity?action=share_create')).body.items.find((i) => i.share?.id === link.share.id);
    expect(after.share.status).toBe('withdrawn');
    const revokeLog = (await api(admin).get('/activity?action=share_revoke')).body.items[0];
    expect(revokeLog.metadata.ownerName).toBe('Mom Smith');
  });

  test('expired links stop working and their copies are removed', async () => {
    const link = await newLink();
    getDb().prepare('UPDATE shares SET expires_at_ms = ? WHERE id = ?').run(Date.now() - 1000, link.share.id);
    const res = await request(pub).get(`/s/${link.token}`).expect(410);
    expect(res.text).toContain('expired');
    expect(shares.purgeEnded()).toBeGreaterThanOrEqual(1);
  });

  test('unknown links, other links’ cookies and odd paths get nothing', async () => {
    await request(pub).get(`/s/${'A'.repeat(43)}`).expect(404);
    await request(pub).get('/s/short').expect(404);
    await request(pub).get('/api/v1/files').set(admin).expect(404); // the app API isn't here
    await request(pub).get('/api/v1/admin/dashboard').set(admin).expect(404);
    const a = await newLink();
    const b = await newLink();
    const cookieA = cookieOf(await unlock(a.token, a.pin));
    await request(pub).get(`/s/${b.token}/f/0`).set('Cookie', cookieA).expect(303);
    await request(pub).get('/s/_/app.css').expect(200);
    await request(pub).get('/s/_/../../src/server.js').expect(404);
  });

  test('files a browser could run are always downloaded, never shown', async () => {
    const link = await newLink({ type: 'document', mime: 'text/html', name: 'page.html', data: Buffer.from('<script>alert(1)</script>') });
    const cookie = cookieOf(await unlock(link.token, link.pin));
    const res = await request(pub).get(`/s/${link.token}/f/0`).set('Cookie', cookie).expect(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  test('a big body or a malformed PIN is turned away cheaply', async () => {
    const link = await newLink();
    await request(pub).post(`/s/${link.token}/unlock`).type('form').send({ pin: 'x'.repeat(5000) }).expect(413);
    await unlock(link.token, 'abcdef').expect(401);
  });
});

test('encrypted copies never contain the original bytes', async () => {
  const data = Buffer.from('family-photo-bytes '.repeat(5000));
  const id = addFile('mom@example.com', { data });
  const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
  const enc = getDb().prepare('SELECT enc_path FROM share_files WHERE share_id = ?').get(res.body.share.id).enc_path;
  expect(fs.readFileSync(enc).includes(Buffer.from('family-photo-bytes'))).toBe(false);
  expect(fs.readFileSync(pathOf(id)).equals(data)).toBe(true); // the original is untouched
});

test('per-address limits: PIN tries and unknown-link lookups', async () => {
  const strict = createPublicApp({ perMinute: 10_000, pinTries: 3, lookups: 2, localIsVisitor: true });
  const id = addFile('mom@example.com');
  const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
  const token = tokenOf(res.body.url);
  for (let i = 0; i < 3; i++) await request(strict).post(`/s/${token}/unlock`).type('form').send({ pin: '000000' });
  const blocked = await request(strict).post(`/s/${token}/unlock`).type('form').send({ pin: res.body.pin }).expect(429);
  expect(blocked.text).toContain('Too many requests');

  await request(strict).get(`/s/${'B'.repeat(43)}`).expect(404);
  await request(strict).get(`/s/${'C'.repeat(43)}`).expect(404);
  await request(strict).get(`/s/${'D'.repeat(43)}`).expect(429);
});

test('compressed request bodies are refused before parsing (audit H-1)', async () => {
  const id = addFile('mom@example.com');
  const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
  const gz = zlib.gzipSync(Buffer.from(`pin=${res.body.pin}`));
  await request(pub).post(`/s/${tokenOf(res.body.url)}/unlock`)
    .set('Content-Type', 'application/x-www-form-urlencoded').set('Content-Encoding', 'gzip').send(gz).expect(415);
});

describe('visitor addresses behind Funnel (audit M-7)', () => {
  test('local, private and CGNAT addresses are never treated as visitors', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:172.18.0.1', '10.1.2.3', '192.168.1.9', '100.64.0.1', '169.254.1.1', 'fd00::1', 'fe80::1']) {
      expect(isLocalAddress(ip)).toBe(true);
    }
    for (const ip of ['203.0.113.7', '::ffff:198.51.100.2', '2001:db8::1']) expect(isLocalAddress(ip)).toBe(false);
  });

  test('logs keep only a short form of the address', () => {
    expect(shortIp('203.0.113.77')).toBe('203.0.113.x');
    expect(shortIp('2001:db8:aa:bb::1')).toBe('2001:db8:aa::x');
  });

  test('with a forwarded visitor address, limits apply per visitor', async () => {
    const strict = createPublicApp({ perMinute: 10_000, pinTries: 2, lookups: 10_000 });
    const id = addFile('mom@example.com');
    const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
    const t = tokenOf(res.body.url);
    const tryFrom = (ip) => request(strict).post(`/s/${t}/unlock`).set('X-Forwarded-For', ip).type('form').send({ pin: '000000' });
    await tryFrom('203.0.113.7');
    await tryFrom('203.0.113.7');
    expect((await tryFrom('203.0.113.7')).status).toBe(429); // this visitor is out of tries
    expect((await tryFrom('198.51.100.2')).status).not.toBe(429); // another visitor is not
  });

  test('without one, per-IP limits are skipped so one attacker cannot block everybody; the link lockout still holds', async () => {
    const strict = createPublicApp({ perMinute: 10_000, pinTries: 2, lookups: 10_000 });
    const id = addFile('mom@example.com');
    const res = await api(mom).post('/shares', { fileIds: [id], minutes: 15 }).expect(201);
    const t = tokenOf(res.body.url);
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await request(strict).post(`/s/${t}/unlock`).type('form').send({ pin: '000000' })).status);
    }
    expect(statuses.slice(0, 4)).toEqual([401, 401, 401, 401]); // not cut off by the per-IP limit of 2
    expect(statuses[4]).toBe(429); // the 5th wrong PIN locks the link
  });
});
