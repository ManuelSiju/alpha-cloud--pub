'use strict';

// Import from a plug-in disk (any user). Always a COPY: the disk stays
// read-only. Each file goes through the same checks as an upload, decided by
// its content, not its name:
//   magic-byte type check (programs and scripts refused), size limit,
//   cleaned file name, free-space check, SHA-256 compared with the library
//   ("Already in cloud" files are skipped)
// and lands in the importer's My Stash folder "Imported from disk – <date>".

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const File = require('../models/File');
const Folder = require('../models/Folder');
const { getDb } = require('../config/database');
const { getStoragePath } = require('../config/storage');
const { logActivity } = require('../middleware/auth');
const { isAllowedMime, hasRoomFor, MAX_FILE_SIZE, STORAGE_FULL_MESSAGE } = require('../middleware/upload');
const { classifyFileType, generateFilename } = require('../utils/helpers');
const { ValidationError } = require('../utils/errors');
const { sniff, cleanName } = require('../utils/sniff');
const { sha256File, findBySha } = require('../utils/fileHash');
const jobQueue = require('./jobQueue');
const notify = require('./notify');
const disks = require('./disks');
const logger = require('../utils/logger');

const MAX_PATHS = 500;
const MAX_FILES = 5000;
const CHECK_MAX = 100;
const checkCache = new Map();

function readHead(file, n = 4100) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    return buf.subarray(0, fs.readSync(fd, buf, 0, n, 0));
  } finally {
    fs.closeSync(fd);
  }
}

/** Expands selected paths (files and folders) into the files the user may import. */
function collect(diskId, user, paths) {
  const out = [];
  const walk = (rel) => {
    if (out.length >= MAX_FILES) return;
    const listing = disks.list(diskId, rel, user, 1, 200);
    let page = 1;
    let entries = listing.entries;
    while (entries.length) {
      for (const e of entries) {
        if (out.length >= MAX_FILES) return;
        if (e.type === 'folder') walk(e.path);
        else out.push(e.path);
      }
      page++;
      entries = page <= Math.ceil(listing.total / 200) ? disks.list(diskId, rel, user, page, 200).entries : [];
    }
  };
  for (const rel of paths) {
    const { full } = disks.resolvePath(disks.get(diskId), rel);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) walk(rel);
    else if (st.isFile()) out.push(rel);
  }
  return [...new Set(out)];
}

function folderFor(user) {
  const d = new Date();
  const name = `Imported from disk – ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const existing = Folder.list({ ownerId: user.id }).find((f) => f.name.toLowerCase() === name.toLowerCase());
  return existing || Folder.create({ name, ownerId: user.id });
}

/** Copies one disk file into the library. Returns 'imported' | 'already' | a skip reason. */
async function importOne(diskId, user, rel, folderId) {
  const { full, size, name } = disks.fileFor(diskId, rel, user);
  if (size > MAX_FILE_SIZE) return 'too large';
  const kind = sniff(readHead(full), name);
  if (kind.blocked) return 'program or script';
  if (!isAllowedMime(kind.mime)) return 'file type not allowed';
  if (!hasRoomFor(size)) throw Object.assign(new Error(STORAGE_FULL_MESSAGE), { stop: true });

  const tmp = path.join(getStoragePath('temp', 'hot'), `import-${crypto.randomBytes(8).toString('hex')}`);
  const h = crypto.createHash('sha256');
  const tap = new Transform({ transform(c, _e, done) { h.update(c); done(null, c); } });
  await pipeline(fs.createReadStream(full), tap, fs.createWriteStream(tmp, { flags: 'wx' }));
  const sha = h.digest('hex');
  try {
    if (await findBySha(size, sha)) return 'already';
    const fileType = classifyFileType(kind.mime);
    const clean = cleanName(name);
    const dir = getStoragePath(fileType === 'photo' ? 'photos' : fileType === 'video' ? 'videos' : 'documents', 'hot');
    const dest = path.join(dir, generateFilename(clean));
    try {
      fs.renameSync(tmp, dest);
    } catch (err) {
      if (err.code !== 'EXDEV') throw err;
      fs.copyFileSync(tmp, dest);
    }
    const created = File.create({
      filename: path.basename(dest), originalName: clean, filePath: dest, fileType,
      mimeType: kind.mime, sizeBytes: size, uploadedBy: user.id, storageLocation: 'hot',
      metadata: { importedFrom: 'disk' }, folderId,
    });
    getDb().prepare('UPDATE files SET sha256 = ? WHERE id = ?').run(sha, created.id);
    if (fileType === 'photo' || fileType === 'video') jobQueue.enqueue('process_file', { fileId: created.id });
    return 'imported';
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function start(diskId, user, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_PATHS || paths.some((p) => typeof p !== 'string')) {
    throw new ValidationError(`Choose 1 to ${MAX_PATHS} files or folders`);
  }
  const files = collect(diskId, user, paths);
  if (!files.length) throw new ValidationError('Nothing to import there');
  const d = disks.get(diskId);
  const task = disks.startTask(diskId, { kind: 'import', user, total: files.length });
  const folder = folderFor(user);
  run(diskId, user, files, folder, task, d.info.model).finally(() => disks.endTask(diskId, task));
  return { started: true, total: files.length, folderId: folder.id, folderName: folder.name };
}

async function run(diskId, user, files, folder, task, model) {
  const counts = { imported: 0, already: 0, skipped: 0 };
  let stopped = null;
  for (const rel of files) {
    if (task.aborted) { stopped = task.aborted; break; }
    try {
      const r = await importOne(diskId, user, rel, folder.id);
      if (r === 'imported') counts.imported++;
      else if (r === 'already') counts.already++;
      else counts.skipped++;
    } catch (err) {
      if (err.stop) { stopped = err.message; break; }
      counts.skipped++;
      logger.warn('Import: file skipped', { error: err.message });
    }
    task.done++;
  }
  logActivity(user.id, 'disk_import', 'disk', null, null, { diskId, model, files: counts.imported, already: counts.already, skipped: counts.skipped, stopped });
  const parts = [`${counts.imported} imported`];
  if (counts.already) parts.push(`${counts.already} already in cloud`);
  if (counts.skipped) parts.push(`${counts.skipped} skipped`);
  notify.create({
    audience: 'user', userId: user.id, kind: 'import', ttlMs: 3 * 24 * 3600_000,
    title: stopped ? `Import stopped: ${stopped}` : `Import finished from ${model}`,
    body: `${parts.join(', ')}. In My Stash → "${folder.name}".`,
    actions: [{ label: 'Open folder', navigate: 'Folder', params: { folderId: folder.id, name: folder.name } }],
  });
}

/** "Already in cloud" marks for files shown in the browser (by content). */
async function check(diskId, user, paths) {
  if (!Array.isArray(paths) || paths.length > CHECK_MAX) throw new ValidationError(`Check up to ${CHECK_MAX} files at a time`);
  const result = {};
  for (const rel of paths) {
    try {
      const { full, size, mtimeMs } = disks.fileFor(diskId, rel, user);
      const key = `${diskId}:${rel}:${size}:${mtimeMs}`;
      if (!checkCache.has(key)) {
        const candidates = getDb().prepare('SELECT COUNT(*) AS n FROM files WHERE is_deleted = 0 AND size_bytes = ?').get(size).n;
        checkCache.set(key, candidates ? !!(await findBySha(size, await sha256File(full))) : false);
        if (checkCache.size > 20000) checkCache.clear();
      }
      result[rel] = checkCache.get(key);
    } catch {
      result[rel] = false;
    }
  }
  return result;
}

module.exports = { start, check, importOne, collect };
