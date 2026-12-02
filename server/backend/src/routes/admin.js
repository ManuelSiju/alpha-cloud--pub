'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/permissions');
const adminController = require('../controllers/adminController');

router.use(tailscaleAuth);
router.use(requireAdmin);

router.get('/dashboard', adminController.dashboard);

// Real storage, RAM and CPU figures (nothing hard-coded), SMART health and
// the last backup. Same as GET /system/resources.
router.get('/system', async (_req, res, next) => {
  try {
    res.json({ system: await require('../services/systemInfo').resources() });
  } catch (err) { next(err); }
});

// qBittorrent on/off. Turning it on asks for the PIN again.
const qb = require('../services/qbittorrent');
const { requirePin } = require('../services/pinCheck');
const { ValidationError } = require('../utils/errors');

router.get('/qbittorrent', async (_req, res, next) => {
  try {
    res.json({ qbittorrent: await qb.status() });
  } catch (err) { next(err); }
});

router.post('/qbittorrent', async (req, res, next) => {
  try {
    const { state, pin } = req.body || {};
    if (state !== 'on' && state !== 'off') throw new ValidationError('state must be "on" or "off"');
    if (state === 'on') {
      requirePin(req.user.id, pin);
      await qb.turnOn(req.user, req);
    } else {
      await qb.turnOff(req.user, req);
    }
    res.json({ qbittorrent: await qb.status() });
  } catch (err) { next(err); }
});

router.post('/qbittorrent/keep-on', async (req, res, next) => {
  try {
    qb.keepOn(req.user, req);
    res.json({ qbittorrent: await qb.status() });
  } catch (err) { next(err); }
});

router.put('/qbittorrent/settings', async (req, res, next) => {
  try {
    qb.setAutoOffHours(req.user, req.body?.autoOffHours, req);
    res.json({ qbittorrent: await qb.status() });
  } catch (err) { next(err); }
});

module.exports = router;
