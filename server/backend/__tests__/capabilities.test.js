'use strict';

// The core on a plain Docker host: one storage path, tiering off, no host
// helpers (alpha-diskd, alpha-ctl). Everything core works; the extras are
// reported as not available and their routes answer 501, never crash.

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-caps-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'storage');
delete process.env.STORAGE_COLD;
delete process.env.HDD_PATH;
process.env.TIERING_ENABLED = 'true';
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ALPHA_DISK_SOCKET = path.join(tmp, 'missing-disk.sock');
process.env.ALPHA_CTL_SOCKET = path.join(tmp, 'missing-ctl.sock');

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const storage = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const { runTieringJob } = require('../src/services/storageTiering');

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };

beforeAll(async () => {
  await initializeDatabase();
  await storage.initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/system', require('../src/routes/system'));
  app.use('/api/v1/disks', require('../src/routes/disks'));
  app.use('/api/v1/torrents', require('../src/routes/torrents'));
  app.use('/api/v1/admin', require('../src/routes/admin'));
  app.use('/api/v1/storage', require('../src/routes/storage'));
  app.use(errorHandler);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('one storage path', () => {
  test('cold storage is the hot path and tiering is off', () => {
    expect(storage.isSinglePath()).toBe(true);
    expect(storage.tieringEnabled()).toBe(false);
    expect(storage.getStoragePath('photos', 'cold').startsWith(process.env.STORAGE_HOT)).toBe(true);
    const usage = storage.getDiskUsage();
    expect(usage.drives.map((d) => d.name)).toEqual(['hot']);
    expect(usage).toMatchObject({ singlePath: true, tiering: false });
  });

  test('the nightly move does nothing', async () => {
    expect(await runTieringJob()).toEqual({ moved: 0, errors: 0, full: false });
  });

  test('storage stats work with one drive', async () => {
    const { stats } = (await request(app).get('/api/v1/storage/stats').set(admin).expect(200)).body;
    expect(stats).toMatchObject({ hotUsedBytes: 0, coldUsedBytes: 0 });
    expect(stats.disks.drives).toHaveLength(1);
  });
});

describe('no host helpers', () => {
  test('capabilities list every extra as not available, with a reason', async () => {
    const { capabilities } = (await request(app).get('/api/v1/system/capabilities').set(admin).expect(200)).body;
    for (const name of ['tiering', 'plugInDisks', 'diskFormat', 'fileLock', 'smart', 'luks', 'ups', 'qbittorrentSwitch', 'firewallSwitch']) {
      expect(capabilities[name]).toEqual({ available: false, reason: expect.any(String) });
    }
    expect(capabilities.plugInDisks.reason).toMatch(/alpha-diskd/);
    expect(capabilities.tiering.reason).toMatch(/One storage path/);
  });

  test('members can read capabilities too (the app hides screens for everyone)', async () => {
    await request(app).get('/api/v1/system/capabilities')
      .set({ 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' }).expect(200);
  });

  test('disk routes answer 501 instead of failing', async () => {
    expect((await request(app).get('/api/v1/disks').set(admin).expect(200)).body.disks).toEqual([]);
    const res = await request(app).post('/api/v1/disks/abc/eject').set(admin).expect(501);
    expect(res.body).toMatchObject({ error: 'Not available on this server', code: 'NOT_AVAILABLE' });
    expect(res.body.details.feature).toBe('plugInDisks');
    await request(app).get('/api/v1/disks/abc/browse').set(admin).expect(501);
    await request(app).post('/api/v1/disks/abc/format').set(admin).send({ fstype: 'ext4', confirm: 'x' }).expect(501);
  });

  test('qBittorrent: status works, switching and torrents answer 501', async () => {
    const s = (await request(app).get('/api/v1/admin/qbittorrent').set(admin).expect(200)).body.qbittorrent;
    expect(s).toMatchObject({ on: false, running: null });
    expect(s.helperError).toMatch(/alpha-ctl/);
    getDb().prepare('UPDATE users SET pin_hash = ? WHERE tailscale_email = ?')
      .run(require('../src/utils/helpers').hashPin('4321'), 'admin@example.com');
    const on = await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on', pin: '4321' }).expect(501);
    expect(on.body.code).toBe('NOT_AVAILABLE');
    expect((await request(app).get('/api/v1/torrents').set(admin).expect(501)).body.code).toBe('NOT_AVAILABLE');
  });

  test('system resources report SMART as not available', async () => {
    const { system } = (await request(app).get('/api/v1/system/resources').set(admin).expect(200)).body;
    expect(system.smart.available).toBe(false);
  });
});

describe('dev mode without Tailscale', () => {
  test('DEV_AUTH_BYPASS makes one real admin user (not in production)', async () => {
    process.env.DEV_AUTH_BYPASS = 'true';
    try {
      await request(app).get('/api/v1/system/capabilities').expect(200);
      const user = getDb().prepare('SELECT role FROM users WHERE tailscale_email = ?').get('dev@localhost');
      expect(user).toEqual({ role: 'admin' });
      process.env.NODE_ENV = 'production';
      await request(app).get('/api/v1/system/capabilities').expect(401);
    } finally {
      delete process.env.DEV_AUTH_BYPASS;
      process.env.NODE_ENV = 'test';
    }
  });
});
