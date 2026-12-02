'use strict';

const express = require('express');
const { tailscaleAuth } = require('../middleware/auth');
const notify = require('../services/notify');
const { ValidationError } = require('../utils/errors');

const router = express.Router();
router.use(tailscaleAuth);

router.get('/', (req, res) => {
  res.json({ notifications: notify.listFor(req.user) });
});

// Ignore: hides it for this person only.
router.post('/:id/dismiss', (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ValidationError('Invalid id');
    notify.dismiss(id, req.user.id);
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
