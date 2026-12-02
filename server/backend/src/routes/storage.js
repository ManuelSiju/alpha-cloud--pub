'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const { getDb } = require('../config/database');
const { getDiskUsage } = require('../config/storage');

router.use(tailscaleAuth);

router.get('/stats', (req, res, next) => {
  try {
    const db = getDb();
    const photoCount = db.prepare("SELECT COUNT(*) as count FROM files WHERE file_type = 'photo' AND is_deleted = 0").get().count;
    const videoCount = db.prepare("SELECT COUNT(*) as count FROM files WHERE file_type = 'video' AND is_deleted = 0").get().count;
    const docCount = db.prepare("SELECT COUNT(*) as count FROM files WHERE file_type = 'document' AND is_deleted = 0").get().count;
    const totalSize = db.prepare('SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE is_deleted = 0').get().total;
    const hotSize = db.prepare("SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE storage_location = 'hot' AND is_deleted = 0").get().total;
    const coldSize = db.prepare("SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE storage_location = 'cold' AND is_deleted = 0").get().total;

    // The signed-in user's own counts, for the home screen tiles.
    const mine = { photos: 0, videos: 0, documents: 0 };
    db.prepare(
      'SELECT file_type, COUNT(*) as count FROM files WHERE uploaded_by = ? AND is_deleted = 0 GROUP BY file_type'
    ).all(req.user.id).forEach((row) => {
      if (row.file_type === 'photo') mine.photos = row.count;
      else if (row.file_type === 'video') mine.videos = row.count;
      else if (row.file_type === 'document') mine.documents = row.count;
    });

    res.json({
      stats: {
        mine,
        photos: photoCount,
        videos: videoCount,
        documents: docCount,
        totalFiles: photoCount + videoCount + docCount,
        totalSizeBytes: totalSize,
        hotUsedBytes: hotSize,
        coldUsedBytes: coldSize,
        disks: getDiskUsage(),
      },
    });
  } catch (err) { next(err); }
});

module.exports = router;
