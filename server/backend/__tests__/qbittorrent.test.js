'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-qb-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ALPHA_CTL_SOCKET = path.join(tmp, 'ctl.sock');

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const { hashPin } = require('../src/utils/helpers');
const qb = require('../src/services/qbittorrent');
const notify = require('../src/services/notify');

// A stand-in for alpha-ctl: records commands and plays the container.
const host = { running: false, commands: [] };
let fakeCtl;

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
const actions = () => getDb().prepare("SELECT action FROM activity_log WHERE action LIKE 'qb_%' ORDER BY id").all().map((r) => r.action);

beforeAll(async () => {
  fakeCtl = net.createServer((sock) => {
    sock.on('data', (d) => {
      const cmd = String(d).trim();
      host.commands.push(cmd);
      if (cmd === 'qb_start') host.running = true;
      if (cmd === 'qb_stop') host.running = false;
      sock.end(`${JSON.stringify({ ok: true, running: host.running, portOpen: host.running, webUi: host.running, startedAt: new Date().toISOString() })}\n`);
    });
  }).listen(process.env.ALPHA_CTL_SOCKET);
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use(express.json());
  app.use('/api/v1/admin', require('../src/routes/admin'));
  app.use('/api/v1/torrents', require('../src/routes/torrents'));
  app.use('/api/v1/notifications', require('../src/routes/notifications'));
  app.use(errorHandler);
  for (const h of [admin, mom]) await request(app).get('/api/v1/notifications').set(h).expect(200);
  getDb().prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin('4321'), idOf('admin@example.com'));
});

afterAll(async () => {
  fakeCtl.close();
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('off by default; torrent routes say so', async () => {
  const s = (await request(app).get('/api/v1/admin/qbittorrent').set(admin).expect(200)).body.qbittorrent;
  expect(s).toMatchObject({ on: false, running: false, autoOffHours: 6 });
  const res = await request(app).get('/api/v1/torrents').set(admin).expect(503);
  expect(res.body.error).toBe('qBittorrent is off. Ask the admin to turn it on.');
});

test('only admins can switch it; turning on needs the PIN', async () => {
  await request(app).post('/api/v1/admin/qbittorrent').set(mom).send({ state: 'on', pin: '4321' }).expect(403);
  await request(app).get('/api/v1/admin/qbittorrent').set(mom).expect(403);
  await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on' }).expect(400);
  await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on', pin: '0000' }).expect(401);
  expect(host.commands).not.toContain('qb_start');

  const on = (await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on', pin: '4321' }).expect(200)).body.qbittorrent;
  expect(on).toMatchObject({ on: true, running: true, portOpen: true });
  expect(Date.parse(on.autoOffAt) - Date.parse(on.onSince)).toBe(6 * 3600_000);
  await request(app).get('/api/v1/torrents').set(admin).expect((r) => expect(r.status).not.toBe(503));

  await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'off' }).expect(200);
  expect(host.running).toBe(false);
  expect(actions()).toEqual(['qb_on', 'qb_off']);
  const titles = notify.listFor({ id: idOf('admin@example.com'), role: 'admin' }).map((n) => n.title);
  expect(titles).toEqual(expect.arrayContaining(['qBittorrent turned on', 'qBittorrent turned off']));
  expect(notify.listFor({ id: idOf('mom@example.com'), role: 'user' })).toHaveLength(0); // admins only
});

test('warns 10 minutes before auto-off, Keep on adds 2 hours, then it turns off by itself', async () => {
  await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on', pin: '4321' }).expect(200);
  const s = qb.state();
  expect(await qb.tick(s.autoOffAt - 11 * 60_000)).toBe('idle');
  expect(await qb.tick(s.autoOffAt - 9 * 60_000)).toBe('warned');
  const warning = notify.listFor({ id: idOf('admin@example.com'), role: 'admin' }).find((n) => n.title === 'qBittorrent turns off in 10 minutes');
  expect(warning.actions).toEqual([expect.objectContaining({ label: 'Keep on 2 more hours', path: '/admin/qbittorrent/keep-on' })]);

  const kept = (await request(app).post('/api/v1/admin/qbittorrent/keep-on').set(admin).expect(200)).body.qbittorrent;
  expect(Date.parse(kept.autoOffAt)).toBe(s.autoOffAt + 2 * 3600_000);
  expect(notify.listFor({ id: idOf('admin@example.com'), role: 'admin' }).some((n) => n.title.startsWith('qBittorrent turns off'))).toBe(false);

  expect(await qb.tick(qb.state().autoOffAt + 1)).toBe('auto-off');
  expect(host.running).toBe(false);
  expect(qb.state().on).toBe(false);
  expect(actions()).toContain('qb_auto_off');
});

test('admin can change the auto-off time', async () => {
  const res = await request(app).put('/api/v1/admin/qbittorrent/settings').set(admin).send({ autoOffHours: 2 }).expect(200);
  expect(res.body.qbittorrent.autoOffHours).toBe(2);
  await request(app).put('/api/v1/admin/qbittorrent/settings').set(admin).send({ autoOffHours: 0 }).expect(400);
});

test('follows changes made outside the app', async () => {
  host.running = true; // e.g. make qb-on
  await qb.reconcile();
  expect(qb.state().on).toBe(true);
  host.running = false; // e.g. a reboot
  await qb.reconcile();
  expect(qb.state().on).toBe(false);
});

test('at most 5 changes per hour', async () => {
  getDb().prepare("DELETE FROM activity_log WHERE action IN ('qb_on', 'qb_off')").run();
  for (let i = 0; i < 5; i++) {
    getDb().prepare("INSERT INTO activity_log (user_id, action) VALUES (?, 'qb_on')").run(idOf('admin@example.com'));
  }
  const res = await request(app).post('/api/v1/admin/qbittorrent').set(admin).send({ state: 'on', pin: '4321' }).expect(429);
  expect(res.body.code).toBe('TOO_MANY_CHANGES');
});

test('notifications: Ignore hides one for that person only', async () => {
  const id = notify.create({ audience: 'all', kind: 'test', title: 'Hello', actions: [{ label: 'Admin thing', adminOnly: true }, { label: 'Browse', navigate: 'Disks' }] });
  const momList = (await request(app).get('/api/v1/notifications').set(mom).expect(200)).body.notifications;
  expect(momList.find((n) => n.id === id).actions.map((a) => a.label)).toEqual(['Browse']);
  await request(app).post(`/api/v1/notifications/${id}/dismiss`).set(mom).expect(200);
  expect((await request(app).get('/api/v1/notifications').set(mom)).body.notifications.some((n) => n.id === id)).toBe(false);
  expect((await request(app).get('/api/v1/notifications').set(admin)).body.notifications.some((n) => n.id === id)).toBe(true);
});
