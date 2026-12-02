'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/permissions');
const { torrentUpload } = require('../middleware/upload');
const torrentController = require('../controllers/torrentController');
const { NotAvailableError } = require('../utils/errors');

router.use(tailscaleAuth);
router.use(requireAdmin);
// Without the host helper qBittorrent can't run here at all (501); when it
// is merely off, torrents can't be listed or added (503).
router.use(async (_req, res, next) => {
  if (require('../services/qbittorrent').isOn()) return next();
  const caps = await require('../services/capabilities').get().catch(() => null);
  if (!caps?.qbittorrentSwitch.available) {
    return next(new NotAvailableError('qbittorrentSwitch', caps?.qbittorrentSwitch.reason || 'qBittorrent is not set up on this server.'));
  }
  res.status(503).json({ error: 'qBittorrent is off. Ask the admin to turn it on.', code: 'QB_OFF' });
});

router.get('/', torrentController.list);
router.post('/add', torrentUpload.single('torrent'), torrentController.add);
router.post('/:id/pause', torrentController.pause);
router.post('/:id/resume', torrentController.resume);
router.delete('/:id', torrentController.remove);

module.exports = router;
