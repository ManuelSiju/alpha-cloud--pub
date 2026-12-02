'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-disks-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ALPHA_DISK_MOUNTS = path.join(tmp, 'mounts');

const express = require('express');
const request = require('supertest');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage, getStoragePath } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const disks = require('../src/services/disks');
const backup = require('../src/services/backup');
const notify = require('../src/services/notify');

const MOUNT = path.join(tmp, 'mounts', 'DISK-1');
const BK = path.join(MOUNT, 'Alpha Cloud Backup');

// Stand-in for alpha-diskd: one ext4 disk at MOUNT.
const fake = {
  present: true, writable: false, mountedAt: 1000, calls: [],
  info() {
    return { id: 'DISK-1', model: 'WD Passport', label: 'BK', fstype: 'ext4', size: 2e12, totalBytes: 2e12, freeBytes: 1.5e12,
      rw: this.writable, mountpoint: MOUNT, mountedAt: this.mountedAt, canLock: true };
  },
  async list() { return { ok: true, disks: this.present ? [this.info()] : [] }; },
  async rw() { this.calls.push('rw'); this.writable = true; return { ok: true }; },
  async ro() { this.calls.push('ro'); this.writable = false; return { ok: true }; },
  async prepare() { this.calls.push('prepare'); fs.mkdirSync(BK, { recursive: true }); return { ok: true }; },
  async lock(_id, p) { this.calls.push(`lock:${p}`); return { ok: true, locked: true }; },
  async eject() { this.calls.push('eject'); this.present = false; return { ok: true }; },
  async format(_id, fstype) { this.calls.push(`format:${fstype}`); return { ok: true }; },
};

let app;
const admin = { 'Tailscale-User-Login': 'admin@example.com', 'Tailscale-User-Name': 'Admin' };
const mom = { 'Tailscale-User-Login': 'mom@example.com', 'Tailscale-User-Name': 'Mom' };
const kid = { 'Tailscale-User-Login': 'kid@example.com', 'Tailscale-User-Name': 'Kid' };
const idOf = (email) => getDb().prepare('SELECT id FROM users WHERE tailscale_email = ?').get(email).id;
const user = (email) => getDb().prepare('SELECT id, name, role FROM users WHERE tailscale_email = ?').get(email);
const forUser = (email) => notify.listFor(user(email));
const actions = () => getDb().prepare('SELECT action FROM activity_log ORDER BY id').all().map((r) => r.action);
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timed out'); };

let n = 0;
function libFile(owner, data, { name, type = 'photo', mime = 'image/jpeg' } = {}) {
  n++;
  const p = path.join(getStoragePath('photos', 'hot'), `lib${n}`);
  fs.writeFileSync(p, data);
  return getDb().prepare(`INSERT INTO files (filename, original_name, file_path, file_type, mime_type, uploaded_by, size_bytes, uploaded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '2026-03-05 10:00:00')`).run(`lib${n}`, name || `photo${n}.jpg`, p, type, mime, idOf(owner), data.length).lastInsertRowid;
}
const replug = async () => { fake.present = true; fake.writable = false; fake.mountedAt += 1; await disks.poll(); };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(2000)]);

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  fs.mkdirSync(MOUNT, { recursive: true });
  disks._setHelper(fake);
  app = express();
  app.use(express.json());
  app.use('/api/v1/disks', require('../src/routes/disks'));
  app.use('/api/v1/activity', require('../src/routes/activity'));
  app.use(errorHandler);
  for (const h of [admin, mom, kid]) await request(app).get('/api/v1/disks').set(h).expect(200);
});

afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  execFileSync('chmod', ['-R', 'u+w', tmp]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('plugging in', () => {
  test('everyone is told; only admins get Back up; nothing runs; a restart does not repeat it', async () => {
    await disks.poll();
    expect(fake.calls).toEqual([]); // nothing without a tap
    const forAdmin = forUser('admin@example.com').find((x) => x.kind === 'disk');
    expect(forAdmin.title).toBe('Disk plugged in: WD Passport 2 TB');
    expect(forAdmin.actions.map((a) => a.label)).toEqual(['Back up', 'Browse', 'Safely unplug']);
    const forMom = forUser('mom@example.com').find((x) => x.kind === 'disk');
    expect(forMom.actions.map((a) => a.label)).toEqual(['Browse', 'Safely unplug']);
    expect(actions().filter((a) => a === 'disk_plugged')).toHaveLength(1);

    disks._reset();
    await disks.poll(); // the server restarted: same plug-in, no second announcement
    expect(actions().filter((a) => a === 'disk_plugged')).toHaveLength(1);

    const log = (await request(app).get('/api/v1/activity?action=disk_plugged').set(admin)).body.items[0];
    expect(log.disk).toEqual({ id: 'DISK-1', model: 'WD Passport', connected: true });
  });

  test('the Disks list shows space, read-only state and the right actions per role', async () => {
    const a = (await request(app).get('/api/v1/disks').set(admin).expect(200)).body.disks[0];
    expect(a).toMatchObject({ id: 'DISK-1', model: 'WD Passport', readOnly: true, freeBytes: 1.5e12, actions: { backup: true, format: true, browse: true, eject: true } });
    const m = (await request(app).get('/api/v1/disks').set(mom).expect(200)).body.disks[0];
    expect(m.actions).toMatchObject({ backup: false, format: false, browse: true, eject: true });
  });
});

describe('browsing', () => {
  beforeAll(() => {
    fs.mkdirSync(path.join(MOUNT, 'Holiday'), { recursive: true });
    fs.writeFileSync(path.join(MOUNT, 'Holiday', 'beach.jpg'), JPEG);
    fs.mkdirSync(path.join(MOUNT, 'System Volume Information'));
    fs.mkdirSync(path.join(MOUNT, '$RECYCLE.BIN'));
    fs.symlinkSync('/etc', path.join(MOUNT, 'etc-link'));
    execFileSync('mkfifo', [path.join(MOUNT, 'pipe')]);
  });

  test('lists folders and files; hides system folders, links and FIFOs', async () => {
    const res = (await request(app).get('/api/v1/disks/DISK-1/browse').set(kid).expect(200)).body;
    expect(res.entries.map((e) => e.name)).toEqual(['Holiday']);
    const inside = (await request(app).get('/api/v1/disks/DISK-1/browse?path=Holiday').set(kid).expect(200)).body;
    expect(inside.entries).toEqual([expect.objectContaining({ name: 'beach.jpg', path: 'Holiday/beach.jpg', type: 'file', image: true })]);
  });

  test('never leaves the disk and never follows links', async () => {
    await request(app).get('/api/v1/disks/DISK-1/browse?path=..').set(kid).expect(400);
    await request(app).get('/api/v1/disks/DISK-1/browse?path=Holiday/../..').set(kid).expect(400);
    await request(app).get('/api/v1/disks/DISK-1/browse?path=etc-link').set(kid).expect(400);
    await request(app).get('/api/v1/disks/DISK-1/file?path=etc-link/passwd').set(kid).expect(400);
    await request(app).get('/api/v1/disks/..%2F..%2Fetc/browse').set(kid).expect((r) => expect([400, 404]).toContain(r.status));
  });

  test('files open with their real type and the safe headers', async () => {
    const r = await request(app).get('/api/v1/disks/DISK-1/file?path=Holiday/beach.jpg').set(kid).expect(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.headers['content-security-policy']).toContain('sandbox');
    fs.writeFileSync(path.join(MOUNT, 'Holiday', 'page.jpg'), '<html><script>alert(1)</script>');
    const h = await request(app).get('/api/v1/disks/DISK-1/file?path=Holiday/page.jpg').set(kid).expect(200);
    expect(h.headers['content-type']).toBe('application/octet-stream'); // the name says jpg, the content does not
  });

  test('browsing is logged once per person', async () => {
    const browses = getDb().prepare("SELECT user_id FROM activity_log WHERE action = 'disk_browse'").all();
    expect(browses.map((b) => b.user_id)).toEqual([idOf('kid@example.com')]);
  });
});

describe('backup', () => {
  let a;
  let b;
  test('members get 403; admins back up new files with the layout, checksums, journal, manifest and db snapshot', async () => {
    a = libFile('mom@example.com', JPEG, { name: 'sunset.jpg' });
    b = libFile('kid@example.com', Buffer.from('%PDF-1.4 school'), { name: 'report.pdf', type: 'document', mime: 'application/pdf' });
    await request(app).post('/api/v1/disks/DISK-1/backup').set(mom).expect(403);
    expect(fake.calls).not.toContain('rw');

    await request(app).post('/api/v1/disks/DISK-1/backup').set(admin).expect(202);
    await waitFor(() => !backup.isRunning('DISK-1'));
    expect(fake.calls.slice(0, 2)).toEqual(['rw', 'prepare']);
    expect(fake.calls).toContain('ro');
    expect(fake.calls).not.toContain('eject'); // stays connected; unplugging is a tap
    expect(fake.present).toBe(true);
    expect((await request(app).get('/api/v1/disks').set(admin)).body.disks).toEqual([
      expect.objectContaining({ id: 'DISK-1', readOnly: true, progress: null }),
    ]);

    const sunset = path.join(BK, 'Mom', '2026', '03', 'sunset.jpg');
    expect(fs.readFileSync(sunset).equals(JPEG)).toBe(true);
    expect(fs.statSync(sunset).mode & 0o777).toBe(0o444);
    expect(fake.calls).toContain('lock:Alpha Cloud Backup/Mom/2026/03/sunset.jpg');
    expect(fs.existsSync(path.join(BK, 'Kid', '2026', '03', 'report.pdf'))).toBe(true);
    expect(fs.readdirSync(path.join(BK, 'db')).some((f) => /^alpha-\d{8}-\d{4}\.sqlite$/.test(f))).toBe(true);
    const manifestName = fs.readdirSync(BK).find((f) => /^manifest-.*\.json$/.test(f));
    const manifest = JSON.parse(fs.readFileSync(path.join(BK, manifestName), 'utf8'));
    expect(manifest.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ fileId: a, name: 'sunset.jpg', owner: 'Mom', sha256: crypto.createHash('sha256').update(JPEG).digest('hex') }),
    ]));
    expect(fs.readdirSync(BK).some((f) => f.includes('.alpha-part-'))).toBe(false);
    const done = forUser('admin@example.com').map((x) => x.title);
    expect(done).toEqual(expect.arrayContaining(['Backup started on WD Passport', expect.stringMatching(/^Backup complete: 2 new files \(.+\) on WD Passport$/)]));
    expect(forUser('mom@example.com').some((x) => x.kind === 'backup')).toBe(false);
    expect(actions()).toEqual(expect.arrayContaining(['backup_started', 'backup_finished']));
    expect(actions()).not.toContain('disk_ejected');
  });

  test('the next run copies nothing again, never overwrites, and names a changed file as a new version', async () => {
    await replug();
    await request(app).post('/api/v1/disks/DISK-1/backup').set(admin).expect(202);
    await waitFor(() => !backup.isRunning('DISK-1'));
    expect(forUser('admin@example.com')[0].title).toBe('Backup complete: nothing new to copy.');

    await replug();
    const orig = path.join(BK, 'Mom', '2026', '03', 'sunset.jpg');
    const before = fs.readFileSync(orig);
    const newContent = Buffer.concat([JPEG, Buffer.from('edited')]);
    const row = getDb().prepare('SELECT file_path FROM files WHERE id = ?').get(a);
    fs.writeFileSync(row.file_path, newContent);
    getDb().prepare('UPDATE files SET sha256 = NULL, size_bytes = ? WHERE id = ?').run(newContent.length, a);
    await request(app).post('/api/v1/disks/DISK-1/backup').set(admin).expect(202);
    await waitFor(() => !backup.isRunning('DISK-1'));
    expect(fs.readFileSync(orig).equals(before)).toBe(true); // untouched
    expect(fs.readFileSync(path.join(BK, 'Mom', '2026', '03', 'sunset (v2).jpg')).equals(newContent)).toBe(true);
    expect(fs.readdirSync(path.join(BK, 'db')).length).toBeGreaterThanOrEqual(2); // a snapshot per run, none replaced
  });

  test('stops at 95% full and keeps what was copied', async () => {
    await replug();
    libFile('mom@example.com', crypto.randomBytes(500), { name: 'big.jpg' });
    const real = fs.statfsSync;
    const spy = jest.spyOn(fs, 'statfsSync').mockImplementation((p) => (String(p).startsWith(MOUNT)
      ? { blocks: 1000, bsize: 1000, bavail: 40 } : real(p)));
    await request(app).post('/api/v1/disks/DISK-1/backup').set(admin).expect(202);
    await waitFor(() => !backup.isRunning('DISK-1'));
    spy.mockRestore();
    const msg = forUser('admin@example.com').find((x) => x.title.startsWith('Backup stopped'));
    expect(msg.title).toBe('Backup stopped: disk full');
    expect(msg.body).toMatch(/saved\. Plug the disk in again to continue\.$/);
    expect(getDb().prepare('SELECT status, reason FROM backup_runs ORDER BY id DESC LIMIT 1').get()).toEqual({ status: 'stopped', reason: 'disk full' });
  });

  test('a run cut off by a power loss is reported at the next plug-in', async () => {
    fs.writeFileSync(path.join(BK, '.journal', 'run-20260101-0000-dead.jsonl'), '{"t":"start"}\n{"t":"file","fileId":1,"path":"x","sha256":"y"}\n');
    disks._reset();
    fake.mountedAt += 1;
    fake.present = true;
    await disks.poll();
    const msg = forUser('admin@example.com').find((x) => x.title.startsWith('Backup stopped: power loss'));
    expect(msg.body).toBe('1 file was saved. Plug the disk in again to continue.');
  });

  test('members cannot see the db folder or manifests; they see their own folder', async () => {
    const root = (await request(app).get(`/api/v1/disks/DISK-1/browse?path=${encodeURIComponent('Alpha Cloud Backup')}`).set(kid).expect(200)).body;
    expect(root.entries.map((e) => e.name).sort()).toEqual(['Kid', 'Mom']);
    await request(app).get(`/api/v1/disks/DISK-1/browse?path=${encodeURIComponent('Alpha Cloud Backup/db')}`).set(kid).expect(404);
    const adminRoot = (await request(app).get(`/api/v1/disks/DISK-1/browse?path=${encodeURIComponent('Alpha Cloud Backup')}`).set(admin).expect(200)).body;
    expect(adminRoot.entries.map((e) => e.name)).toEqual(expect.arrayContaining(['db', '.journal']));
  });
});

describe('import, safe unplug, format', () => {
  test('copies into "Imported from disk – <date>"; skips programs and files already in the cloud; the disk is unchanged', async () => {
    fs.mkdirSync(path.join(MOUNT, 'Import'), { recursive: true });
    fs.writeFileSync(path.join(MOUNT, 'Import', 'new.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), crypto.randomBytes(900)]));
    fs.writeFileSync(path.join(MOUNT, 'Import', 'again.jpg'), JPEG); // same bytes as the photo on the disk earlier? no: same as library? see below
    fs.writeFileSync(path.join(MOUNT, 'Import', 'tool.jpg'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0])); // ELF named .jpg
    fs.writeFileSync(path.join(MOUNT, 'Import', 'run.sh'), '#!/bin/sh\necho hi\n');
    libFile('admin@example.com', JPEG, { name: 'copy.jpg' }); // makes again.jpg "already in cloud"
    const before = fs.readdirSync(path.join(MOUNT, 'Import')).sort();

    const check = (await request(app).post('/api/v1/disks/DISK-1/check').set(mom).send({ paths: ['Import/again.jpg', 'Import/new.jpg'] }).expect(200)).body;
    expect(check.inCloud).toEqual({ 'Import/again.jpg': true, 'Import/new.jpg': false });

    const res = await request(app).post('/api/v1/disks/DISK-1/import').set(mom).send({ paths: ['Import'] }).expect(202);
    expect(res.body.folderName).toMatch(/^Imported from disk – \d{4}-\d{2}-\d{2}$/);
    await waitFor(() => forUser('mom@example.com').some((x) => x.kind === 'import'));
    const msg = forUser('mom@example.com').find((x) => x.kind === 'import');
    expect(msg.body).toMatch(/^1 imported, 1 already in cloud, 2 skipped\./);
    const imported = getDb().prepare('SELECT original_name, folder_id, uploaded_by FROM files WHERE folder_id = ?').all(res.body.folderId);
    expect(imported).toEqual([expect.objectContaining({ original_name: 'new.jpg', uploaded_by: idOf('mom@example.com') })]);
    expect(fs.readdirSync(path.join(MOUNT, 'Import')).sort()).toEqual(before); // copy, never move
    expect(actions()).toContain('disk_import');
  });

  test('Safely unplug waits for running work, then everyone hears it is safe', async () => {
    const d = disks.get('DISK-1');
    const task = disks.startTask('DISK-1', { kind: 'import', user: user('mom@example.com'), total: 40 });
    task.done = 12;
    const res = (await request(app).post('/api/v1/disks/DISK-1/eject').set(kid).expect(200)).body;
    expect(res).toEqual({ waiting: true, message: "Mom is importing (12/40). We'll tell you when it's safe to unplug." });
    expect(fake.present).toBe(true);
    await disks.endTask('DISK-1', task);
    expect(fake.present).toBe(false);
    expect(forUser('mom@example.com').some((x) => x.title === 'Safe to unplug: WD Passport')).toBe(true);
    expect(d).toBeTruthy();
  });

  test('a running backup or import shows its progress on the disk; nothing unmounts by itself', async () => {
    await replug();
    const task = disks.startTask('DISK-1', { kind: 'backup', user: user('admin@example.com'), total: 900 });
    task.done = 120;
    task.copied = 30;
    const [d] = (await request(app).get('/api/v1/disks').set(admin)).body.disks;
    expect(d.progress).toEqual({ kind: 'backup', by: 'Admin', done: 120, total: 900, copied: 30 });
    await disks.endTask('DISK-1', task);
    await disks.poll();
    expect(fake.present).toBe(true);
  });

  test('format: admin only, with the disk name typed exactly', async () => {
    await replug();
    await request(app).post('/api/v1/disks/DISK-1/format').set(mom).send({ fstype: 'ext4', confirm: 'WD Passport' }).expect(403);
    await request(app).post('/api/v1/disks/DISK-1/format').set(admin).send({ fstype: 'ext4', confirm: 'wd passport' }).expect(400);
    await request(app).post('/api/v1/disks/DISK-1/format').set(admin).send({ fstype: 'ntfs', confirm: 'WD Passport' }).expect(400);
    expect(fake.calls.some((c) => c.startsWith('format'))).toBe(false);
    await request(app).post('/api/v1/disks/DISK-1/format').set(admin).send({ fstype: 'ext4', confirm: 'WD Passport' }).expect(200);
    expect(fake.calls).toContain('format:ext4');
  });

  test('after removal the Activity Log shows the disk as not connected', async () => {
    fake.present = false;
    await disks.poll();
    const log = (await request(app).get('/api/v1/activity?action=disk_plugged').set(admin)).body.items;
    expect(log.every((i) => i.disk.connected === false)).toBe(true);
  });
});

test('disk previews are made in the worker with limits, only from mounted disks', async () => {
  const { diskThumb } = require('../src/services/fileProcessing');
  const sharp = require('sharp');
  const src = path.join(tmp, 'mounts', 'pic.png');
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#2080f0' } }).png().toFile(src);
  const dest = path.join(getStoragePath('thumbnails', 'hot'), 'disks', 'x.jpg');
  await diskThumb({ src, dest });
  const meta = await sharp(dest).metadata();
  expect(Math.max(meta.width, meta.height)).toBe(320);
  // Tile size; the viewer size never enlarges a small picture; odd sizes are refused.
  await diskThumb({ src, dest, max: 512 });
  expect((await sharp(dest).metadata()).width).toBe(512);
  await diskThumb({ src, dest, max: 1600 });
  expect((await sharp(dest).metadata()).width).toBe(800);
  await expect(diskThumb({ src, dest, max: 99999 })).rejects.toThrow(/unsupported/);
  await expect(diskThumb({ src: '/etc/passwd', dest })).rejects.toThrow(/outside/);
});
