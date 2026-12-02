'use strict';

// Plug-in disks, as the app sees them.
//
// alpha-diskd (root, on the host) mounts every USB filesystem read-only.
// This module notices new ones, tells everybody (admins get Back up, everyone
// gets Browse / Ignore / Safely unplug), keeps track of who is using a disk,
// lets anyone browse it safely, and unmounts it on Safely unplug once
// running work has finished, or after 30 minutes without use.

const fs = require('fs');
const path = require('path');
const { logActivity } = require('../middleware/auth');
const { AppError, NotFoundError, ValidationError } = require('../utils/errors');
const notify = require('./notify');
const settings = require('./appSettings');
const logger = require('../utils/logger');

let helper = require('./diskd');

const BACKUP_DIR = 'Alpha Cloud Backup';
const HIDDEN = new Set(['$RECYCLE.BIN', 'System Volume Information', 'lost+found']);
const POLL_MS = 5_000;
const privacyOn = () => process.env.BACKUP_FOLDER_PRIVACY !== 'false';

/** id -> { info, tasks: Map, lastUsed, pendingEject, users: Map(userId -> {name, at}) } */
const disks = new Map();
let polling = false;

function sizeText(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  const v = bytes / 1000 ** i;
  return `${parseFloat(v.toFixed(i === 0 || v >= 100 ? 0 : 1))} ${units[i]}`;
}
const label = (info) => `${info.model}${info.size ? ` ${sizeText(info.size)}` : ''}`;
const ref = (id) => `disk:${id}`;

function get(id) {
  const d = disks.get(id);
  if (!d) throw new NotFoundError('Disk (it may have been unplugged)');
  return d;
}

function seenKeys() {
  return new Set(settings.get('disks_seen', []));
}
function markSeen(key) {
  const keys = [...seenKeys(), key].slice(-50);
  settings.set('disks_seen', keys);
}

function plugNotification(id, info) {
  notify.create({
    audience: 'all',
    kind: 'disk',
    ref: ref(id),
    title: `Disk plugged in: ${label(info)}`,
    body: 'Nothing happens until you choose.',
    actions: [
      { label: 'Back up', method: 'POST', path: `/disks/${id}/backup`, adminOnly: true },
      { label: 'Browse', navigate: 'DiskBrowse', params: { diskId: id, name: info.model } },
      { label: 'Safely unplug', method: 'POST', path: `/disks/${id}/eject` },
    ],
  });
}

async function onPlugged(info) {
  const key = `${info.id}:${info.mountedAt}`;
  disks.set(info.id, { info, tasks: new Map(), lastUsed: Date.now(), pendingEject: null, users: new Map() });
  if (seenKeys().has(key)) return; // already announced (server restarted)
  markSeen(key);
  logActivity(null, 'disk_plugged', 'disk', null, null, {
    diskId: info.id, model: info.model, size: info.size, mountedAt: info.mountedAt, fstype: info.fstype,
  });
  plugNotification(info.id, info);
  try {
    require('./backup').checkInterrupted(info);
  } catch (err) {
    logger.warn('Could not check for an interrupted backup', { error: err.message });
  }
}

function onRemoved(id) {
  const d = disks.get(id);
  disks.delete(id);
  notify.resolve(`${ref(id)}%`);
  if (d) {
    logActivity(null, 'disk_removed', 'disk', null, null, { diskId: id, model: d.info.model });
    for (const t of d.tasks.values()) t.aborted = 'disk unplugged';
  }
}

/** One look at what alpha-diskd has mounted. */
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const { disks: list } = await helper.list();
    const ids = new Set(list.map((x) => x.id));
    for (const id of [...disks.keys()]) if (!ids.has(id)) onRemoved(id);
    for (const info of list) {
      const known = disks.get(info.id);
      // A new plug-in has a new mountedAt; a remount for a backup keeps it.
      if (!known || known.info.mountedAt !== info.mountedAt) await onPlugged(info);
      else known.info = info;
    }
  } catch (err) {
    // No disk helper on this server: plug-in disks are simply not offered.
    if (err.code !== 'NOT_AVAILABLE') logger.warn('Disk check failed', { error: err.message });
  } finally {
    polling = false;
  }
}

function touch(id, user) {
  const d = get(id);
  d.lastUsed = Date.now();
  if (user) d.users.set(user.id, { name: user.name, at: Date.now() });
  return d;
}

/** Running work on a disk (backup, import) so Safely unplug waits for it. */
function startTask(id, { kind, user, total = 0 }) {
  const d = touch(id, user);
  const task = { id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, userId: user?.id, userName: user?.name, done: 0, total, aborted: null };
  d.tasks.set(task.id, task);
  return task;
}

async function endTask(id, task) {
  const d = disks.get(id);
  if (!d) return;
  d.tasks.delete(task.id);
  d.lastUsed = Date.now();
  if (!d.tasks.size && d.pendingEject) {
    const by = d.pendingEject;
    d.pendingEject = null;
    await doEject(id, by, 'after work finished').catch((err) => logger.warn('Delayed unplug failed', { id, error: err.message }));
  }
}

function busyText(d) {
  const t = [...d.tasks.values()][0];
  if (!t) return null;
  const what = t.kind === 'backup' ? 'backing up' : 'importing';
  return `${t.userName || 'Someone'} is ${what} (${t.done}/${t.total || '?'})`;
}

async function doEject(id, user, why) {
  const d = get(id);
  await helper.eject(id);
  disks.delete(id);
  notify.resolve(`${ref(id)}%`);
  notify.create({
    audience: 'all', kind: 'disk', ref: `${ref(id)}:safe`, ttlMs: 3600_000,
    title: `Safe to unplug: ${d.info.model}`,
  });
  logActivity(user ? user.id : null, 'disk_ejected', 'disk', null, null, {
    diskId: id, model: d.info.model,
  });
}

/** Safely unplug: now, or once running work on the disk has finished. */
async function eject(id, user) {
  const d = touch(id, user);
  if (d.tasks.size) {
    d.pendingEject = user;
    const message = `${busyText(d)}. We'll tell you when it's safe to unplug.`;
    notify.create({ audience: 'user', userId: user.id, kind: 'disk', ref: `${ref(id)}:wait`, title: message, ttlMs: 6 * 3600_000 });
    return { waiting: true, message };
  }
  await doEject(id, user, 'manual');
  return { waiting: false, message: 'Safe to unplug' };
}

// ---- Browsing ---------------------------------------------------------------

/** Absolute path inside the disk for `rel`, refusing .., symlinks and anything outside. */
function resolvePath(d, rel = '') {
  if (typeof rel !== 'string' || rel.length > 2048 || rel.includes('\0')) throw new ValidationError('Bad path');
  const parts = rel.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) throw new ValidationError('Bad path');
  const root = d.info.mountpoint;
  let cur = root;
  for (const p of parts) {
    cur = path.join(cur, p);
    const st = fs.lstatSync(cur, { throwIfNoEntry: false });
    if (!st) throw new NotFoundError('Path');
    if (st.isSymbolicLink()) throw new ValidationError('Links are not followed');
  }
  if (cur !== root && !cur.startsWith(root + path.sep)) throw new ValidationError('Bad path');
  return { full: cur, parts };
}

/** What a member may not see inside "Alpha Cloud Backup" (other people's private copies, db). */
function hiddenForUser(d, parts, user, isDir) {
  if (user.role === 'admin' || !privacyOn() || parts[0] !== BACKUP_DIR) return false;
  if (parts.length === 1) return false;
  const top = parts[1];
  if (top === 'db' || top === '.journal' || /^manifest-.*\.json$/.test(top)) return true;
  const owners = require('./backup').ownerFolders(d);
  const owner = owners.get(top);
  if (!owner || owner.userId === user.id) return false;
  if (isDir) return false;
  // Another member's folder: only what was in the Family Stash.
  const rec = require('./backup').recordForPath(d, parts.join('/'));
  return rec ? !rec.family : false;
}

const MEDIA = /\.(jpe?g|png|gif|webp|heic|heif|avif|tiff?|bmp|mp4|mov|m4v|webm|mkv|avi|3gp|mp3|m4a|wav|flac|aac|ogg)$/i;
// Have a preview (routes/disks.js /thumb): pictures, and a frame of videos.
const IMAGE = /\.(jpe?g|png|gif|webp|heic|heif|avif|tiff?|bmp)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i;

function list(id, rel, user, page = 1, limit = 100) {
  const d = touch(id, user);
  const { full, parts } = resolvePath(d, rel);
  const st = fs.lstatSync(full);
  if (!st.isDirectory()) throw new ValidationError('Not a folder');
  if (hiddenForUser(d, parts, user, true)) throw new NotFoundError('Path');
  const entries = [];
  for (const name of fs.readdirSync(full)) {
    if (HIDDEN.has(name) || name.includes('.alpha-part-')) continue;
    const p = path.join(full, name);
    const s = fs.lstatSync(p, { throwIfNoEntry: false });
    if (!s || !(s.isDirectory() || s.isFile())) continue; // links, devices, FIFOs, sockets: never shown
    const childParts = [...parts, name];
    if (hiddenForUser(d, childParts, user, s.isDirectory())) continue;
    entries.push({
      name,
      path: childParts.join('/'),
      type: s.isDirectory() ? 'folder' : 'file',
      size: s.isFile() ? s.size : null,
      modifiedAt: new Date(s.mtimeMs).toISOString(),
      media: s.isFile() && MEDIA.test(name),
      image: s.isFile() && IMAGE.test(name),
      video: s.isFile() && VIDEO.test(name),
    });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'folder' ? -1 : 1));
  const l = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
  const p = Math.max(parseInt(page, 10) || 1, 1);
  // "Browsed" is logged once per person per plug-in.
  d.browsed = d.browsed || new Set();
  if (!d.browsed.has(user.id)) {
    d.browsed.add(user.id);
    logActivity(user.id, 'disk_browse', 'disk', null, null, { diskId: id, model: d.info.model });
  }
  return { path: parts.join('/'), entries: entries.slice((p - 1) * l, p * l), total: entries.length, page: p, limit: l };
}

/** A regular file on the disk the user may see: { full, size, name }. */
function fileFor(id, rel, user) {
  const d = touch(id, user);
  const { full, parts } = resolvePath(d, rel);
  const st = fs.lstatSync(full);
  if (!st.isFile()) throw new ValidationError('Not a file');
  if (hiddenForUser(d, parts, user, false)) throw new NotFoundError('Path');
  return { full, size: st.size, name: parts[parts.length - 1], mtimeMs: st.mtimeMs, disk: d };
}

// ---- Public view ------------------------------------------------------------

function view(id, user) {
  const d = disks.get(id);
  if (!d) return null;
  const now = Date.now();
  const users = [...d.users.values()].filter((u) => now - u.at < 5 * 60_000).map((u) => u.name);
  const last = require('./backup').lastRunFor(id);
  return {
    id,
    model: d.info.model,
    label: d.info.label,
    fstype: d.info.fstype,
    sizeBytes: d.info.size,
    totalBytes: d.info.totalBytes,
    freeBytes: d.info.freeBytes,
    canLock: d.info.canLock,
    lockNote: d.info.canLock ? null : "This disk can't lock files; nothing will be deleted from it",
    mountedAt: new Date(d.info.mountedAt).toISOString(),
    readOnly: !d.info.rw,
    busy: busyText(d),
    // The running backup or import, for a progress bar on the disk.
    progress: progressOf(d),
    usedBy: [...new Set([...users, ...[...d.tasks.values()].map((t) => t.userName).filter(Boolean)])],
    lastBackup: last,
    actions: {
      browse: true,
      backup: user.role === 'admin' && !d.tasks.size,
      eject: true,
      format: user.role === 'admin' && !d.tasks.size,
    },
  };
}

function progressOf(d) {
  const t = [...d.tasks.values()].find((x) => x.kind === 'backup') || [...d.tasks.values()][0];
  if (!t) return null;
  return { kind: t.kind, by: t.userName || null, done: t.done, total: t.total, copied: t.copied ?? null };
}

function listForUser(user) {
  return [...disks.keys()].map((id) => view(id, user)).filter(Boolean);
}

/** Is the disk from this plug-in event still connected? (Activity Log button.) */
function connected(id, mountedAt) {
  const d = disks.get(id);
  return !!d && (!mountedAt || d.info.mountedAt === mountedAt);
}

async function format(id, user, fstype, confirm) {
  const d = touch(id, user);
  if (user.role !== 'admin') throw new AppError('Only an admin can format a disk', 403, 'FORBIDDEN');
  if (d.tasks.size) throw new AppError(busyText(d), 409, 'DISK_BUSY');
  if (!['ext4', 'exfat'].includes(fstype)) throw new ValidationError('Choose ext4 or exFAT');
  if (typeof confirm !== 'string' || confirm.trim() !== d.info.model) {
    throw new ValidationError(`Type the disk name exactly: ${d.info.model}`);
  }
  logActivity(user.id, 'disk_format', 'disk', null, null, { diskId: id, model: d.info.model, fstype });
  await helper.format(id, fstype);
  disks.delete(id);
  notify.resolve(`${ref(id)}%`);
  return { formatted: true };
}

function startDiskWatch() {
  poll();
  setInterval(poll, POLL_MS).unref();
}

module.exports = {
  BACKUP_DIR,
  poll,
  get,
  touch,
  startTask,
  endTask,
  eject,
  list,
  fileFor,
  resolvePath,
  view,
  listForUser,
  connected,
  format,
  sizeText,
  startDiskWatch,
  _setHelper: (h) => { helper = h; },
  _reset: () => disks.clear(),
  _helper: () => helper,
};
