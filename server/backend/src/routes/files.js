'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const fileController = require('../controllers/fileController');

router.use(tailscaleAuth);

router.get('/', fileController.list);
router.get('/recent', fileController.recent);
router.get('/family-stash', fileController.familyStash);
router.get('/search', fileController.search);
router.post('/move', fileController.move);
router.post('/links', fileController.downloadLinks);
router.get('/trash', fileController.listTrash);
router.post('/trash/empty', fileController.emptyTrash);
router.post('/:id/restore', fileController.restore);
router.delete('/:id/permanent', fileController.deleteForever);
router.get('/:id', fileController.get);
router.get('/:id/download', fileController.download);
router.get('/:id/stream', fileController.stream);
router.get('/:id/thumbnail', fileController.thumbnail);
router.delete('/:id', fileController.remove);

module.exports = router;
