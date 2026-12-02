'use strict';

// Public share links, managed from the app (tailnet only). The public side
// that opens them lives in src/publicServer.js on a separate port.
//
//   GET    /shares/config            whether links are set up, allowed durations
//   POST   /shares                   { fileIds | folderId, minutes } -> { share, url, pin }
//   GET    /shares?scope=mine|all    your links (admins: everyone's with scope=all)
//   DELETE /shares/:id               withdraw (the link's owner or an admin)

const express = require('express');
const { tailscaleAuth, logActivity } = require('../middleware/auth');
const shares = require('../services/shares');
const { ValidationError } = require('../utils/errors');

const router = express.Router();
router.use(tailscaleAuth);

router.get('/config', (_req, res) => {
  res.json({ enabled: !!shares.publicBaseUrl(), durations: shares.DURATIONS, maxFiles: shares.MAX_FILES });
});

router.post('/', async (req, res, next) => {
  try {
    const { fileIds, folderId, minutes } = req.body || {};
    const result = await shares.createShare(req.user, { fileIds, folderId, minutes });
    logActivity(req.user.id, 'share_create', 'share', result.share.id, req, {
      title: result.share.title,
      minutes: result.share.minutes,
      fileCount: result.share.fileCount,
      kind: result.share.kind,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(result);
  } catch (err) { next(err); }
});

router.get('/', (req, res, next) => {
  try {
    const list = shares.listShares(req.user, { scope: req.query.scope === 'all' ? 'all' : 'mine' });
    res.json({ shares: list, total: list.length });
  } catch (err) { next(err); }
});

router.delete('/:id', (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ValidationError('Invalid id');
    const before = shares.findById(id);
    const share = shares.revokeShare(req.user, id);
    if (before && !before.revoked_at_ms) {
      logActivity(req.user.id, 'share_revoke', 'share', id, req, {
        title: share.title,
        // Only when it was someone else's link (an admin stepping in).
        ownerName: before.created_by !== req.user.id ? share.createdByName : undefined,
      });
    }
    res.json({ share });
  } catch (err) { next(err); }
});

module.exports = router;
