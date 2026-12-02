'use strict';

const cron = require('node-cron');
const { getDb } = require('../config/database');
const logger = require('../utils/logger');

function startSessionCleanupJob() {
  cron.schedule('*/15 * * * *', () => {
    try {
      const db = getDb();
      db.prepare("UPDATE sessions SET is_active = 0 WHERE last_active < datetime('now', '-15 minutes')").run();
    } catch (err) {
      logger.warn('Session cleanup failed', { error: err.message });
    }
  });
  logger.info('Session cleanup job scheduled (every 15 minutes)');
}

module.exports = { startSessionCleanupJob };
