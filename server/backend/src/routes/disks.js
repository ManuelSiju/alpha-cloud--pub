'use strict';

// Plug-in disks. Every user can see, browse, import from and safely unplug
// any disk; only admins can back up to one or format it.
//
//   GET  /disks                         connected disks (space, who is using it, last backup)
//   GET  /disks/:id/browse?path=&page=  one folder (read-only, no links/devices)
//   POST /disks/:id/check {paths}       which files are "Already in cloud"
//   GET  /disks/:id/file?path=          open/download a file (session or signed link)
//   POST /disks/:id/links {paths}       signed download links (Download Manager)
//   GET  /disks/:id/thumb?path=&size=   image preview, size tile (512 px) or view (1600 px)
//   POST /disks/:id/import {paths}      copy into "Imported from disk – <date>"
//   POST /disks/:id/backup              admin: back up the library to this disk
//   POST /disks/:id/eject               Safely unplug (waits for running work)
//   POST /disks/:id/format              admin: {fstype, confirm: <disk name>}

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tailscaleAuth } = require('../middleware/auth');
const { fileHeaders } = require('../middleware/security');
const { requireAdmin } = require('../middleware/permissions');
const { ValidationError, NotFoundError, NotAvailableError } = require('../utils/errors');
const capabilities = require('../services/capabilities');
const { getStoragePath } = require('../config/storage');
const { sniff } = require('../utils/sniff');
const disks = require('../services/disks');
const backup = require('../services/backup');
const diskImport = require('../services/diskImport');
const session = require('../services/session');
const jobQueue = require('../services/jobQueue');

const router = express.Router();
router.use(tailscaleAuth);

const ID = /^[A-Za-z0-9-]{1,64}$/;
router.param('id', (req, _res, next, id) => (ID.test(id) ? next() : next(new ValidationError('Invalid disk'))));

router.get('/', (req, res) => {
  res.json({ disks: disks.listForUser(req.user), backup: backup.summary() });
});

// Everything below needs the disk helper (Linux host extra): 501 without it.
function requireCapability(name) {
  return async (_req, _res, next) => {
    try {
      const cap = (await capabilities.get())[name];
      next(cap.available ? undefined : new NotAvailableError(name, cap.reason));
    } catch (err) { next(err); }
  };
}
router.use('/:id', requireCapability('plugInDisks'));

router.get('/:id/browse', (req, res, next) => {
  try {
    res.json(disks.list(req.params.id, String(req.query.path || ''), req.user, req.query.page, req.query.limit));
  } catch (err) { next(err); }
});

router.post('/:id/check', async (req, res, next) => {
  try {
    res.json({ inCloud: await diskImport.check(req.params.id, req.user, req.body?.paths || []) });
  } catch (err) { next(err); }
});

function readHead(full) {
  const fd = fs.openSync(full, 'r');
  try {
    const buf = Buffer.alloc(4100);
    return buf.subarray(0, fs.readSync(fd, buf, 0, 4100, 0));
  } finally {
    fs.closeSync(fd);
  }
}

router.get('/:id/file', (req, res, next) => {
  try {
    const { full, size, name } = disks.fileFor(req.params.id, String(req.query.path || ''), req.user);
    // The type comes from the file's content, never from its name.
    const kind = sniff(readHead(full), name);
    fileHeaders(res, kind.mime || 'application/octet-stream', name, { download: req.query.dl === '1' || !!kind.blocked });
    res.setHeader('Accept-Ranges', 'bytes');
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.setHeader('Content-Range', `bytes */${size}`);
        return res.status(416).end();
      }
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(full, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Length': size });
    fs.createReadStream(full).pipe(res);
  } catch (err) { next(err); }
});

router.post('/:id/links', (req, res, next) => {
  try {
    const paths = Array.isArray(req.body?.paths) ? req.body.paths.slice(0, 100) : [];
    const links = paths.map((p) => {
      disks.fileFor(req.params.id, String(p), req.user); // may this person see it?
      const { sig, exp } = session.signLink(`disk:${req.params.id}:${p}`, Date.now(), 24 * 3600_000);
      return { path: p, url: `/disks/${req.params.id}/file?path=${encodeURIComponent(p)}&dl=1&exp=${exp}&sig=${sig}` };
    });
    res.json({ links });
  } catch (err) { next(err); }
});

const PREVIEWABLE = /\.(jpe?g|png|gif|webp|heic|heif|avif|tiff?|bmp|mp4|mov|m4v|webm|mkv|avi|3gp)$/i;
// Grid tiles, and the full-screen viewer (always JPEG, rotated upright).
const PREVIEW_SIZES = { tile: 512, view: 1600 };
router.get('/:id/thumb', async (req, res, next) => {
  try {
    const rel = String(req.query.path || '');
    if (!PREVIEWABLE.test(rel)) throw new NotFoundError('Preview');
    const { full, size, mtimeMs } = disks.fileFor(req.params.id, rel, req.user);
    const max = PREVIEW_SIZES[req.query.size] || PREVIEW_SIZES.tile;
    const dir = path.join(getStoragePath('thumbnails', 'hot'), 'disks');
    const dest = path.join(dir, `${crypto.createHash('sha1').update(`${req.params.id}\0${rel}\0${size}\0${mtimeMs}\0${max}`).digest('hex')}.jpg`);
    if (!fs.existsSync(dest)) {
      jobQueue.enqueue('disk_thumb', { src: full, dest, max }, { maxAttempts: 1, priority: 5 });
      // The worker usually takes well under a second.
      for (let i = 0; i < 16 && !fs.existsSync(dest); i++) await new Promise((r) => setTimeout(r, 500));
      if (!fs.existsSync(dest)) throw new NotFoundError('Preview (not ready yet)');
    }
    fileHeaders(res, 'image/jpeg', 'preview.jpg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(dest, { headers: { 'Content-Type': 'image/jpeg' } });
  } catch (err) { next(err); }
});

router.post('/:id/import', async (req, res, next) => {
  try {
    res.status(202).json(await diskImport.start(req.params.id, req.user, req.body?.paths));
  } catch (err) { next(err); }
});

router.post('/:id/backup', requireAdmin, async (req, res, next) => {
  try {
    res.status(202).json(await backup.start(req.params.id, req.user, req));
  } catch (err) { next(err); }
});

router.post('/:id/eject', async (req, res, next) => {
  try {
    res.json(await disks.eject(req.params.id, req.user));
  } catch (err) { next(err); }
});

router.post('/:id/format', requireAdmin, requireCapability('diskFormat'), async (req, res, next) => {
  try {
    const { fstype, confirm } = req.body || {};
    res.json(await disks.format(req.params.id, req.user, fstype, confirm));
  } catch (err) { next(err); }
});

module.exports = router;
