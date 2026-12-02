'use strict';

// Backups to a plug-in disk (admin only, started by a tap; never scheduled).
//
// One way only, server -> disk. Nothing on the disk is ever deleted,
// overwritten or renamed (except our own ".alpha-part-*" temp files, which
// are renamed into place once verified).
//   * Files not on the disk yet go to
//     "Alpha Cloud Backup/<owner>/<YYYY>/<MM>/<original name>" (a numeric
//     suffix when the name is taken; " (v2)" when a file's content changed).
//   * Each copy: temp name -> fsync -> SHA-256 read back and compared with the
//     library -> rename -> fsync folder -> read-only (+ chattr +i on ext4).
//     Only then is it recorded, in an append-only journal on the disk, so a
//     power cut or unplug mid-way loses at most the file being copied and the
//     next run carries on.
//   * Each run also writes db/alpha-YYYYMMDD-HHMM.sqlite (SQLite online
//     backup, the same API as `sqlite3 .backup`) and manifest-YYYYMMDD-HHMM.json
//     (file id, name, folder, owner, sha256) next to it. Never overwritten.
//   * The disk is read-write only while copying; read-only again after.
//   * Stops at 95% full (keeping everything copied), warns at 90%.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { getDb } = require('../config/database');
const { logActivity } = require('../middleware/auth');
const { AppError } = require('../utils/errors');
const { ensureSha } = require('../utils/fileHash');
const { cleanName } = require('../utils/sniff');
const notify = require('./notify');
const settings = require('./appSettings');
const disks = require('./disks');
const logger = require('../utils/logger');

const WARN_RATIO = 0.9;
const STOP_RATIO = 0.95;
const running = new Map(); // diskId -> run
const recordCache = new Map(); // diskId -> { key, files: Map, paths: Map, owners: Map }

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

// ---- What is already on a disk ---------------------------------------------

function readRecords(root) {
  const files = new Map(); // fileId -> [{ sha256, path, ... }]
  const paths = new Map(); // relPath -> record
  const owners = new Map(); // ownerFolder -> { userId }
  const runs = []; // { runId, started, ended, saved }
  const add = (r) => {
    if (!r || !r.fileId || !r.path) return;
    const list = files.get(r.fileId) || [];
    if (!list.some((x) => x.path === r.path)) list.push(r);
    files.set(r.fileId, list);
    paths.set(r.path, r);
    if (r.ownerFolder) owners.set(r.ownerFolder, { userId: r.ownerId });
  };
  for (const name of safeReaddir(root)) {
    if (/^manifest-.*\.json$/.test(name)) {
      try {
        (JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')).files || []).forEach(add);
      } catch { /* a damaged manifest: the journals still know */ }
    }
  }
  const jdir = path.join(root, '.journal');
  for (const name of safeReaddir(jdir)) {
    if (!/^run-.*\.jsonl$/.test(name)) continue;
    const run = { runId: name.slice(4, -6), started: false, ended: false, saved: 0 };
    for (const line of fs.readFileSync(path.join(jdir, name), 'utf8').split('\n')) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.t === 'start') run.started = true;
      if (e.t === 'end') run.ended = true;
      if (e.t === 'file') { add(e); run.saved++; }
    }
    runs.push(run);
  }
  return { files, paths, owners, runs };
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function records(d) {
  const root = path.join(d.info.mountpoint, disks.BACKUP_DIR);
  const key = `${d.info.mountedAt}:${d.info.rw}`;
  const hit = recordCache.get(d.info.id);
  if (hit && hit.key === key) return hit;
  const r = { key, ...readRecords(root) };
  recordCache.set(d.info.id, r);
  return r;
}

const ownerFolders = (d) => records(d).owners;
const recordForPath = (d, rel) => records(d).paths.get(rel.split('/').slice(1).join('/')) || null;

// ---- Copying ----------------------------------------------------------------

async function fsyncPath(p, flags = 'r') {
  const fd = await fs.promises.open(p, flags);
  try { await fd.sync(); } finally { await fd.close(); }
}

async function sha256(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

/** A name in `dir` not taken yet: "a.jpg", "a (2).jpg", ... (suffix before the extension). */
function freeName(dir, name, tag = '') {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 10000; i++) {
    const candidate = `${base}${tag}${i > 1 ? ` (${i})` : ''}${ext}`;
    if (!fs.existsSync(path.join(dir, candidate))) return candidate;
  }
  throw new Error('Too many files with the same name');
}

/** Copies src to dest (which must not exist) and proves the copy matches `expected`. */
async function copyVerified(src, dest, runId, expected) {
  const tmp = `${dest}.alpha-part-${runId}`;
  const h = crypto.createHash('sha256');
  const tap = new Transform({ transform(c, _e, done) { h.update(c); done(null, c); } });
  await pipeline(fs.createReadStream(src), tap, fs.createWriteStream(tmp, { flags: 'wx' }));
  await fsyncPath(tmp, 'r+');
  const read = h.digest('hex');
  const back = await sha256(tmp);
  if (read !== expected || back !== expected) {
    fs.rmSync(tmp, { force: true }); // our own temp file
    throw Object.assign(new Error('The copy did not match the original'), { reason: 'verify failure' });
  }
  // Never replace anything: a hard link fails if the name exists; filesystems
  // without hard links (exFAT, FAT) check first, then rename.
  try {
    fs.linkSync(tmp, dest);
    fs.unlinkSync(tmp);
  } catch (err) {
    if (err.code === 'EEXIST') throw err;
    if (fs.existsSync(dest)) throw Object.assign(new Error('Name already taken'), { code: 'EEXIST' });
    fs.renameSync(tmp, dest);
  }
  await fsyncPath(path.dirname(dest));
}

function appendJournal(file, entry) {
  const fd = fs.openSync(file, 'a');
  try {
    fs.writeSync(fd, `${JSON.stringify(entry)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function usage(mp) {
  const s = fs.statfsSync(mp);
  const total = s.blocks * s.bsize;
  const free = s.bavail * s.bsize;
  return { total, free, ratio: total ? (total - free) / total : 0 };
}

function reasonFor(err, run) {
  if (run.task.aborted) return run.task.aborted;
  if (err.reason) return err.reason;
  if (err.code === 'ENOSPC') return 'disk full';
  if (['EIO', 'ENODEV', 'ENXIO', 'ENOENT', 'EROFS'].includes(err.code)) return 'disk unplugged';
  return err.message;
}

function ownerFolderNames(existing) {
  const users = getDb().prepare('SELECT id, name FROM users').all();
  const byUser = new Map([...existing].map(([folder, o]) => [o.userId, folder]));
  const taken = new Set(existing.keys());
  const names = new Map();
  for (const u of users) {
    if (byUser.has(u.id)) { names.set(u.id, byUser.get(u.id)); continue; }
    let n = cleanName(u.name || `user-${u.id}`);
    if (taken.has(n) || n === 'db' || n.startsWith('.')) n = `${n} (${u.id})`;
    taken.add(n);
    names.set(u.id, n);
  }
  return names;
}

function tellAdmins(title, body, extra = {}) {
  notify.create({ audience: 'admins', kind: 'backup', title, body, ttlMs: 7 * 24 * 3600_000, ...extra });
}

// ---- A run --------------------------------------------------------------------

/** Starts a backup (returns at once); progress shows on the disk and in notifications. */
async function start(diskId, user, req) {
  if (user.role !== 'admin') throw new AppError('Only an admin can back up to a disk', 403, 'FORBIDDEN');
  if (running.has(diskId)) throw new AppError('A backup to this disk is already running', 409, 'BACKUP_RUNNING');
  const d = disks.get(diskId);
  if (d.tasks.size) throw new AppError('Someone is using this disk; try again when they finish', 409, 'DISK_BUSY');
  const files = getDb().prepare(`SELECT f.*, fo.name AS folder_name FROM files f
    LEFT JOIN folders fo ON fo.id = f.folder_id WHERE f.is_deleted = 0 ORDER BY f.id`).all();
  const task = disks.startTask(diskId, { kind: 'backup', user, total: files.length });
  const runId = `${stamp()}-${crypto.randomBytes(2).toString('hex')}`;
  const rowId = getDb().prepare('INSERT INTO backup_runs (disk_id, disk_model, started_by) VALUES (?, ?, ?)')
    .run(diskId, d.info.model, user.id).lastInsertRowid;
  const run = { diskId, user, task, runId, rowId, model: d.info.model, copied: 0, bytes: 0, files };
  running.set(diskId, run);
  logActivity(user.id, 'backup_started', 'disk', null, req, { diskId, model: d.info.model });
  tellAdmins(`Backup started on ${d.info.model}`, `${files.length} files to check.`);
  execute(run).finally(() => {
    running.delete(diskId);
    disks.endTask(diskId, task);
  });
  return { started: true, runId, files: files.length };
}

async function execute(run) {
  const { diskId, task } = run;
  const helper = disks._helper();
  let journal;
  let warned = false;
  let lastProgress = 0;
  try {
    await helper.rw(diskId);
    await disks.poll(); // pick up the read-write mount point
    await helper.prepare(diskId);
    const d = disks.get(diskId);
    const mp = d.info.mountpoint;
    const root = path.join(mp, disks.BACKUP_DIR);
    fs.mkdirSync(path.join(root, '.journal'), { recursive: true });
    fs.mkdirSync(path.join(root, 'db'), { recursive: true });
    journal = path.join(root, '.journal', `run-${run.runId}.jsonl`);
    appendJournal(journal, { t: 'start', at: new Date().toISOString(), by: run.user.id });

    const have = readRecords(root);
    const folders = ownerFolderNames(have.owners);
    const manifest = [];

    for (const f of run.files) {
      if (task.aborted) throw Object.assign(new Error(task.aborted), { reason: task.aborted });
      task.done++;
      if (!fs.existsSync(f.file_path)) continue;
      const sha = await ensureSha(f);
      const prior = (have.files.get(f.id) || []).filter((r) => fs.existsSync(path.join(root, r.path)));
      if (prior.some((r) => r.sha256 === sha)) continue; // already on this disk

      const u = usage(mp);
      if ((u.total - u.free + f.size_bytes) / u.total >= STOP_RATIO) {
        throw Object.assign(new Error('disk full'), { reason: 'disk full' });
      }
      if (!warned && u.ratio >= WARN_RATIO) {
        warned = true;
        tellAdmins(`${run.model} is 90% full`, 'The backup continues and stops at 95%.');
      }

      const when = new Date(f.uploaded_at.replace(' ', 'T') + 'Z');
      const relDir = path.join(folders.get(f.uploaded_by) || 'Unknown', String(when.getUTCFullYear()), pad(when.getUTCMonth() + 1));
      const dir = path.join(root, relDir);
      fs.mkdirSync(dir, { recursive: true });
      const name = freeName(dir, cleanName(f.original_name), prior.length ? ` (v${prior.length + 1})` : '');
      const dest = path.join(dir, name);
      await copyVerified(f.file_path, dest, run.runId, sha);
      fs.chmodSync(dest, 0o444);
      const rel = path.join(relDir, name).split(path.sep).join('/');
      if (d.info.canLock) {
        await helper.lock(diskId, `${disks.BACKUP_DIR}/${rel}`).catch((err) => logger.warn('Could not lock backed-up file', { error: err.message }));
      }
      const entry = {
        t: 'file', fileId: f.id, name: f.original_name, folder: f.folder_name || null,
        owner: getDb().prepare('SELECT name FROM users WHERE id = ?').get(f.uploaded_by)?.name || null,
        ownerId: f.uploaded_by, ownerFolder: folders.get(f.uploaded_by) || 'Unknown',
        sha256: sha, size: f.size_bytes, path: rel, family: true,
      };
      appendJournal(journal, entry);
      manifest.push(entry);
      run.copied++;
      task.copied = run.copied;
      run.bytes += f.size_bytes || 0;
      if (Date.now() - lastProgress > 2000) {
        lastProgress = Date.now();
        notify.upsert(`disk:${diskId}:backup`, {
          audience: 'admins', kind: 'backup', title: `Backing up to ${run.model}`,
          body: `${task.done} of ${task.total} files checked, ${run.copied} copied`, progress: task.done / task.total,
        });
      }
    }

    // Database snapshot and this run's manifest (never overwrite).
    const snapName = freeName(path.join(root, 'db'), `alpha-${stamp()}.sqlite`);
    const snapTmp = path.join(root, 'db', `${snapName}.alpha-part-${run.runId}`);
    await getDb().backup(snapTmp);
    await fsyncPath(snapTmp, 'r+');
    fs.renameSync(snapTmp, path.join(root, 'db', snapName));
    fs.chmodSync(path.join(root, 'db', snapName), 0o444);
    const manName = freeName(root, `manifest-${stamp()}.json`);
    const manTmp = path.join(root, `${manName}.alpha-part-${run.runId}`);
    fs.writeFileSync(manTmp, JSON.stringify({
      version: 1, runId: run.runId, createdAt: new Date().toISOString(), disk: run.model,
      database: `db/${snapName}`, files: manifest.map(({ t, ...rest }) => rest),
    }, null, 1), { flag: 'wx' });
    await fsyncPath(manTmp, 'r+');
    fs.renameSync(manTmp, path.join(root, manName));
    fs.chmodSync(path.join(root, manName), 0o444);
    await fsyncPath(root);
    if (d.info.canLock) {
      for (const p of [`db/${snapName}`, manName]) {
        await helper.lock(diskId, `${disks.BACKUP_DIR}/${p}`).catch(() => {});
      }
    }
    appendJournal(journal, { t: 'end', at: new Date().toISOString(), copied: run.copied });
    recordCache.delete(diskId);

    const u = usage(mp);
    // Read-only again, but still connected: unplugging is always the admin's tap.
    await helper.ro(diskId);
    await disks.poll();
    finishRun(run, run.copied ? 'complete' : 'nothing_new', null, u);
    notify.resolve(`disk:${diskId}:backup`);
    const after = "It stays connected, read-only. Tap Safely unplug when you're done.";
    if (run.copied) {
      tellAdmins(`Backup complete: ${run.copied} new files (${disks.sizeText(run.bytes)}) on ${run.model}`, after);
    } else {
      tellAdmins('Backup complete: nothing new to copy.', after);
    }
    logActivity(run.user.id, 'backup_finished', 'disk', null, null, {
      diskId, model: run.model, files: run.copied, bytes: run.bytes,
    });
  } catch (err) {
    const reason = reasonFor(err, run);
    logger.warn('Backup stopped', { diskId, reason, error: err.message });
    if (journal) {
      try { appendJournal(journal, { t: 'end', at: new Date().toISOString(), stopped: reason, copied: run.copied }); } catch { /* disk gone */ }
    }
    try { await helper.ro(diskId); } catch { /* unplugged */ }
    let u = null;
    try { u = usage(disks.get(diskId).info.mountpoint); } catch { /* gone */ }
    finishRun(run, 'stopped', reason, u);
    notify.resolve(`disk:${diskId}:backup`);
    tellAdmins(`Backup stopped: ${reason}`,
      `${run.copied} file${run.copied === 1 ? ' was' : 's were'} saved. Plug the disk in again to continue.`);
    logActivity(run.user.id, 'backup_failed', 'disk', null, null, { diskId, model: run.model, reason, files: run.copied });
  }
}

function finishRun(run, status, reason, u) {
  getDb().prepare(`UPDATE backup_runs SET finished_at = CURRENT_TIMESTAMP, status = ?, reason = ?,
    files_copied = ?, bytes_copied = ?, disk_free_bytes = ?, disk_total_bytes = ? WHERE id = ?`)
    .run(status, reason, run.copied, run.bytes, u ? u.free : null, u ? u.total : null, run.rowId);
}

/** On plug-in: a run that never finished (power cut, pulled out) is reported once. */
function checkInterrupted(info) {
  const root = path.join(info.mountpoint, disks.BACKUP_DIR);
  if (!fs.existsSync(root)) return;
  const { runs } = readRecords(root);
  const reported = new Set(settings.get('backup_interrupted_reported', []));
  for (const r of runs) {
    if (!r.started || r.ended || reported.has(r.runId) || running.has(info.id)) continue;
    reported.add(r.runId);
    logActivity(null, 'backup_failed', 'disk', null, null, { diskId: info.id, model: info.model, reason: 'power loss or unplugged', files: r.saved });
    tellAdmins('Backup stopped: power loss or the disk was unplugged',
      `${r.saved} file${r.saved === 1 ? ' was' : 's were'} saved. Plug the disk in again to continue.`);
  }
  settings.set('backup_interrupted_reported', [...reported].slice(-100));
}

/** Runs left "running" by a server restart. */
function recoverRuns() {
  getDb().prepare(`UPDATE backup_runs SET status = 'stopped', reason = 'server restarted', finished_at = CURRENT_TIMESTAMP
    WHERE status = 'running'`).run();
}

function formatRun(r) {
  if (!r) return null;
  const at = r.finished_at || r.started_at;
  const ageDays = at ? Math.floor((Date.now() - Date.parse(`${at.replace(' ', 'T')}Z`)) / 86400_000) : null;
  return {
    diskId: r.disk_id, diskModel: r.disk_model, status: r.status, reason: r.reason,
    filesCopied: r.files_copied, bytesCopied: r.bytes_copied,
    startedAt: new Date(`${r.started_at.replace(' ', 'T')}Z`).toISOString(),
    finishedAt: r.finished_at ? new Date(`${r.finished_at.replace(' ', 'T')}Z`).toISOString() : null,
    diskFreeBytes: r.disk_free_bytes, diskTotalBytes: r.disk_total_bytes,
    ageDays,
  };
}

function lastRunFor(diskId) {
  return formatRun(getDb().prepare('SELECT * FROM backup_runs WHERE disk_id = ? ORDER BY id DESC LIMIT 1').get(diskId));
}

/** For the health card: the last finished backup anywhere, and a reminder after 14 days. */
function summary() {
  const last = formatRun(getDb().prepare("SELECT * FROM backup_runs WHERE status != 'running' ORDER BY id DESC LIMIT 1").get());
  const lastGood = formatRun(getDb().prepare("SELECT * FROM backup_runs WHERE status IN ('complete', 'nothing_new') ORDER BY id DESC LIMIT 1").get());
  return {
    last,
    lastSuccessful: lastGood,
    reminder: !lastGood || lastGood.ageDays > 14
      ? (lastGood ? `The last backup was ${lastGood.ageDays} days ago. Plug in a disk and tap Back up.` : 'No backup yet. Plug in a disk and tap Back up.')
      : null,
  };
}

module.exports = {
  start, execute, checkInterrupted, recoverRuns, ownerFolders, recordForPath, lastRunFor, summary,
  readRecords, freeName, copyVerified, isRunning: (id) => running.has(id),
};
