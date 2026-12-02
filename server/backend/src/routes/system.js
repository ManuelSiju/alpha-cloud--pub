'use strict';

const express = require('express');
const { tailscaleAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/permissions');

const router = express.Router();
router.use(tailscaleAuth);

// What this server supports beyond the core (any signed-in user: the app
// hides screens and buttons for anything not available).
router.get('/capabilities', async (_req, res, next) => {
  try {
    res.json({ capabilities: await require('../services/capabilities').get() });
  } catch (err) { next(err); }
});

// Live CPU, RAM, storage space, SMART health, last backup (admin).
router.get('/resources', requireAdmin, async (_req, res, next) => {
  try {
    res.json({ system: await require('../services/systemInfo').resources() });
  } catch (err) { next(err); }
});

module.exports = router;
