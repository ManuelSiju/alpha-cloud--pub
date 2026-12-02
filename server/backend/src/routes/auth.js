'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const { hashPin } = require('../utils/helpers');
const { ValidationError } = require('../utils/errors');
const pinLockout = require('../services/pinLockout');
const session = require('../services/session');
const User = require('../models/User');
const { getDiskUsage } = require('../config/storage');

router.use(tailscaleAuth);

router.get('/whoami', (req, res) => {
  const storageUsed = User.getStorageUsage(req.user.id);
  res.json({
    user: {
      ...req.user,
      ...User.format(User.findById(req.user.id)),
      storageUsedBytes: storageUsed,
      hasPIN: req.user.hasPIN,
      serverStorage: getDiskUsage(),
    },
  });
});

const { PIN_PATTERN, checkPinOrThrow } = require('../services/pinCheck');

router.post('/setup-pin', (req, res, next) => {
  try {
    const { pin, currentPin } = req.body;
    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
      throw new ValidationError('PIN must be exactly 4 digits');
    }

    // Changing an existing PIN requires the current one. A forgotten PIN is
    // reset by an admin (see README).
    const user = User.findById(req.user.id);
    if (user?.pin_hash) {
      if (typeof currentPin !== 'string' || !PIN_PATTERN.test(currentPin)) {
        throw new ValidationError('Current PIN is required to change your PIN');
      }
      checkPinOrThrow(req.user.id, currentPin, user.pin_hash);
    }

    User.update(req.user.id, { pin_hash: hashPin(pin) });
    // Setting the PIN also starts a session, so no second prompt is needed.
    res.json({ success: true, message: 'PIN set successfully', ...session.issue(req.user) });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-pin', (req, res, next) => {
  try {
    const { pin } = req.body;
    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
      throw new ValidationError('PIN must be exactly 4 digits');
    }

    const user = User.findById(req.user.id);
    if (!user?.pin_hash) throw new ValidationError('No PIN configured. Set up PIN first.');

    checkPinOrThrow(req.user.id, pin, user.pin_hash);
    res.json({ success: true, verified: true, ...session.issue(req.user) });
  } catch (err) {
    next(err);
  }
});

// Members can change their display name. Tailscale only sets it on first login.
router.patch('/me', (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 50) throw new ValidationError('Name must be 1 to 50 characters');
    User.update(req.user.id, { name });
    res.json({ user: { ...User.format(User.findById(req.user.id)), hasPIN: req.user.hasPIN } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
