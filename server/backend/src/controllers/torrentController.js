'use strict';

const Torrent = require('../models/Torrent');
const qb = require('../services/qbittorrentClient');
const { logActivity } = require('../middleware/auth');
const { NotFoundError, ValidationError } = require('../utils/errors');
const logger = require('../utils/logger');

async function list(req, res, next) {
  try {
    const qbTorrents = await qb.list().catch(() => []);
    const dbTorrents = Torrent.findAll();

    const hashMap = new Map(qbTorrents.map(t => [t.hash, t]));
    const merged = dbTorrents.map(t => {
      const live = hashMap.get(t.torrent_hash);
      if (live) {
        Torrent.update(t.torrent_hash, {
          status: mapQbStatus(live.state),
          progress: live.progress,
          download_rate: live.dlspeed,
          upload_rate: live.upspeed,
          size_bytes: live.size,
        });
      }
      return { ...Torrent.format(t), ...(live ? { liveProgress: live.progress, downloadRate: live.dlspeed } : {}) };
    });

    res.json({ torrents: merged, total: merged.length });
  } catch (err) { next(err); }
}

async function add(req, res, next) {
  try {
    const { magnet } = req.body;
    const torrentFile = req.file;

    if (!magnet && !torrentFile) throw new ValidationError('Provide a magnet link or .torrent file');

    let hash, name;

    if (magnet) {
      const match = magnet.match(/xt=urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/);
      if (!match) throw new ValidationError('Invalid magnet link');
      hash = match[1].toLowerCase();
      const dnMatch = magnet.match(/dn=([^&]+)/);
      name = dnMatch ? decodeURIComponent(dnMatch[1]) : hash;
      await qb.addMagnet(magnet);
    } else {
      const fs = require('fs');
      const torrentData = fs.readFileSync(torrentFile.path);
      hash = await qb.addTorrentFile(torrentData);
      name = torrentFile.originalname.replace('.torrent', '');
      fs.unlinkSync(torrentFile.path);
    }

    Torrent.create({ hash, name, addedBy: req.user.id });
    logActivity(req.user.id, 'add_torrent', 'torrent', null, req, { name });

    res.status(201).json({ success: true, hash, name });
  } catch (err) { next(err); }
}

async function pause(req, res, next) {
  try {
    const torrent = Torrent.findById(parseInt(req.params.id));
    if (!torrent) throw new NotFoundError('Torrent');
    await qb.pause(torrent.torrent_hash);
    Torrent.update(torrent.torrent_hash, { status: 'paused' });
    res.json({ success: true });
  } catch (err) { next(err); }
}

async function resume(req, res, next) {
  try {
    const torrent = Torrent.findById(parseInt(req.params.id));
    if (!torrent) throw new NotFoundError('Torrent');
    await qb.resume(torrent.torrent_hash);
    Torrent.update(torrent.torrent_hash, { status: 'downloading' });
    res.json({ success: true });
  } catch (err) { next(err); }
}

async function remove(req, res, next) {
  try {
    const torrent = Torrent.findById(parseInt(req.params.id));
    if (!torrent) throw new NotFoundError('Torrent');
    const { deleteFiles = false } = req.body;
    await qb.remove(torrent.torrent_hash, deleteFiles).catch(() => {});
    Torrent.delete(torrent.torrent_hash);
    logActivity(req.user.id, 'delete_torrent', 'torrent', torrent.id, req);
    res.json({ success: true });
  } catch (err) { next(err); }
}

function mapQbStatus(state) {
  const map = {
    downloading: 'downloading', stalledDL: 'downloading',
    uploading: 'completed', stalledUP: 'completed',
    pausedDL: 'paused', pausedUP: 'paused',
    error: 'error', missingFiles: 'error',
    queuedDL: 'downloading', checkingDL: 'downloading',
  };
  return map[state] || 'downloading';
}

module.exports = { list, add, pause, resume, remove };
