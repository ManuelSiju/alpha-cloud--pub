'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-tier-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.ARCHIVE_AFTER_DAYS = '30';

const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage, getStoragePath } = require('../src/config/storage');
const upload = require('../src/middleware/upload');
const { runTieringJob, verifiedCopy } = require('../src/services/storageTiering');

let n = 0;
function oldFile(data = crypto.randomBytes(300_000)) {
  n++;
  const p = path.join(getStoragePath('photos', 'hot'), `t${n}.jpg`);
  fs.writeFileSync(p, data);
  const id = getDb().prepare(`INSERT INTO files (filename, original_name, file_path, file_type, size_bytes, uploaded_at)
    VALUES (?, ?, ?, 'photo', ?, datetime('now', '-40 days'))`).run(`t${n}.jpg`, `t${n}.jpg`, p, data.length).lastInsertRowid;
  return { id, p, data };
}
const row = (id) => getDb().prepare('SELECT file_path, storage_location FROM files WHERE id = ?').get(id);

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
});
afterAll(async () => {
  closeDatabase();
  const logger = require('../src/utils/logger');
  await new Promise((resolve) => { logger.on('finish', resolve); logger.end(); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
afterEach(() => jest.restoreAllMocks());

describe('hot -> cold tiering', () => {
  test('copies, verifies, updates the record, then deletes the original', async () => {
    const f = oldFile();
    const result = await runTieringJob({ force: true });
    expect(result.moved).toBeGreaterThanOrEqual(1);
    const r = row(f.id);
    expect(r.storage_location).toBe('cold');
    expect(r.file_path.startsWith(getStoragePath('photos', 'cold'))).toBe(true);
    expect(fs.readFileSync(r.file_path).equals(f.data)).toBe(true);
    expect(fs.existsSync(f.p)).toBe(false);
    expect(fs.existsSync(`${r.file_path}.part`)).toBe(false);
  });

  test('a copy that does not match keeps the original and the record unchanged', async () => {
    const f = oldFile();
    const result = await runTieringJob({
      force: true,
      afterCopy: (part) => { const b = fs.readFileSync(part); b[10] ^= 0xff; fs.writeFileSync(part, b); },
    });
    expect(result.errors).toBe(1);
    expect(row(f.id)).toEqual({ file_path: f.p, storage_location: 'hot' });
    expect(fs.readFileSync(f.p).equals(f.data)).toBe(true);
    const dest = path.join(getStoragePath('photos', 'cold'), path.basename(f.p));
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  });

  test('a leftover copy from an interrupted run is replaced, not trusted', async () => {
    const f = oldFile();
    const dest = path.join(getStoragePath('photos', 'cold'), path.basename(f.p));
    fs.writeFileSync(dest, 'half-written');
    fs.writeFileSync(`${dest}.part`, 'junk');
    await runTieringJob({ force: true });
    expect(fs.readFileSync(dest).equals(f.data)).toBe(true);
    expect(row(f.id).storage_location).toBe('cold');
  });

  test('a 95% full HDD stops the run and keeps files on the SSD', async () => {
    const f = oldFile();
    jest.spyOn(fs, 'statfsSync').mockImplementation(() => ({ blocks: 1000, bsize: 1_000_000, bavail: 40 }));
    const result = await runTieringJob({ force: true });
    expect(result.full).toBe(true);
    expect(row(f.id).storage_location).toBe('hot');
    expect(fs.existsSync(f.p)).toBe(true);
  });

  test('verifiedCopy refuses a source that cannot be read', async () => {
    await expect(verifiedCopy(path.join(tmp, 'nope'), path.join(tmp, 'out'))).rejects.toThrow();
    expect(fs.existsSync(path.join(tmp, 'out'))).toBe(false);
  });
});

describe('space limits', () => {
  const at = (usedPct) => jest.spyOn(fs, 'statfsSync').mockImplementation(() => ({
    blocks: 1_000_000, bsize: 1_000_000, bavail: Math.round(1_000_000 * (1 - usedPct)),
  }));

  test('uploads are refused at 95% in use, allowed below', () => {
    at(0.94);
    expect(upload.hasRoomFor(1_000_000)).toBe(true);
    expect(upload.hasRoomFor(20_000_000_000)).toBe(false); // would push past 95%
    jest.restoreAllMocks();
    at(0.95);
    expect(upload.hasRoomFor(1)).toBe(false);
  });

  test('drives report warning from 90% and full from 95%', () => {
    const { getDiskUsage } = require('../src/config/storage');
    at(0.89);
    expect(getDiskUsage().drives[0].level).toBe('ok');
    jest.restoreAllMocks();
    at(0.91);
    expect(getDiskUsage().drives[0].level).toBe('warning');
    jest.restoreAllMocks();
    at(0.96);
    expect(getDiskUsage()).toMatchObject({ level: 'full' });
  });

  test('the refusal message is the one the app shows', () => {
    expect(upload.STORAGE_FULL_MESSAGE).toBe('Server storage is full. Ask the admin to free space.');
  });
});

describe('database migrations', () => {
  test('a failing migration is rolled back completely and stops startup', () => {
    const Database = require('better-sqlite3');
    const { runMigrations } = require('../src/config/database');
    const db = new Database(':memory:');
    runMigrations(db);
    const before = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
    const bad = { version: 999, sql: 'CREATE TABLE half_done (x INTEGER); INSERT INTO no_such_table VALUES (1);' };
    expect(() => runMigrations(db, [bad])).toThrow(/migration v999 failed/);
    expect(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v).toBe(before);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").get()).toBeUndefined();
    db.close();
  });
});
