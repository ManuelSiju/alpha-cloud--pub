'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth, logActivity } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/permissions');
const User = require('../models/User');
const { NotFoundError, ValidationError } = require('../utils/errors');
const pinLockout = require('../services/pinLockout');
const { getDb } = require('../config/database');

router.use(tailscaleAuth);

router.get('/', requireAdmin, (req, res) => {
  const users = User.findAll().map(User.format);
  res.json({ users, total: users.length });
});

// Every member can list the family for the Family tab filter. No emails:
// those stay admin-only.
router.get('/family', (req, res, next) => {
  try {
    const members = getDb().prepare(`
      SELECT u.id, u.name,
        (SELECT COUNT(*) FROM files f WHERE f.uploaded_by = u.id AND f.is_deleted = 0) AS fileCount
      FROM users u ORDER BY u.name COLLATE NOCASE
    `).all().map((m) => ({ ...m, initials: initialsOf(m.name) }));
    res.json({ members, total: members.length });
  } catch (err) { next(err); }
});

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

router.put('/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const before = User.findById(id);
    if (!before) throw new NotFoundError('User');
    const { name, role, storage_quota_gb } = req.body;
    if (role !== undefined && !['user', 'admin'].includes(role)) throw new ValidationError('Invalid role');
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 100)) {
      throw new ValidationError('Invalid name');
    }
    if (storage_quota_gb !== undefined && !(Number.isFinite(storage_quota_gb) && storage_quota_gb > 0)) {
      throw new ValidationError('Invalid storage quota');
    }
    User.update(id, { name, role, storage_quota_gb });
    const updated = User.findById(id);
    if (role !== undefined && role !== before.role) {
      logActivity(req.user.id, 'role_change', 'user', id, req, { targetName: before.name, from: before.role, to: role });
    }
    res.json({ user: User.format(updated) });
  } catch (err) { next(err); }
});

// Admin reset for a forgotten PIN. The user sets a new one on next app launch.
router.post('/:id/reset-pin', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const target = User.findById(id);
    if (!target) throw new NotFoundError('User');
    User.update(id, { pin_hash: null });
    pinLockout.recordSuccess(id);
    logActivity(req.user.id, 'reset_pin', 'user', id, req, { targetName: target.name });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// Signs a user out on every phone: their sessions stop working at once and
// the app asks for the PIN again.
router.post('/:id/sign-out-all', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const target = User.findById(id);
    if (!target) throw new NotFoundError('User');
    require('../services/session').revokeAll(id);
    logActivity(req.user.id, 'sign_out_all', 'user', id, req, { targetName: target.name });
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.delete('/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id);
    if (id === req.user.id) throw new ValidationError('Cannot delete your own account');
    const target = User.findById(id);
    if (!target) throw new NotFoundError('User');
    User.delete(id);
    logActivity(req.user.id, 'remove_user', 'user', id, req, { targetName: target.name, targetEmail: target.tailscale_email });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
