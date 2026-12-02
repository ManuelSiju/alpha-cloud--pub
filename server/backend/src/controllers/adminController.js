'use strict';

const { getDb } = require('../config/database');
const User = require('../models/User');

function dashboard(req, res, next) {
  try {
    const db = getDb();

    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
    const fileCount = db.prepare('SELECT COUNT(*) as count FROM files WHERE is_deleted = 0').get().count;
    const totalSize = db.prepare('SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE is_deleted = 0').get().total;
    const activeSessions = User.getActiveSessions();
    const recentActivity = db.prepare(`
      SELECT al.*, u.name FROM activity_log al
      LEFT JOIN users u ON u.id = al.user_id
      ORDER BY al.timestamp DESC LIMIT 20
    `).all();

    const photoCount = db.prepare("SELECT COUNT(*) as count FROM files WHERE file_type = 'photo' AND is_deleted = 0").get().count;
    const videoCount = db.prepare("SELECT COUNT(*) as count FROM files WHERE file_type = 'video' AND is_deleted = 0").get().count;
    const torrentCount = db.prepare("SELECT COUNT(*) as count FROM torrents").get().count;

    res.json({
      dashboard: {
        users: { total: userCount, active: activeSessions.length },
        files: { total: fileCount, photos: photoCount, videos: videoCount, totalSizeBytes: totalSize },
        torrents: { total: torrentCount },
        activeSessions,
        recentActivity,
      },
    });
  } catch (err) { next(err); }
}

module.exports = { dashboard };
