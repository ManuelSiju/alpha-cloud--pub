'use strict';

// Logs (and records in the Activity Log) when hot or cold storage crosses 90%
// ("warning") or 95% ("full": uploads and new share links are refused).
// Checked every 15 minutes; each level change is reported once.

const { getDiskUsage } = require('../config/storage');
const { logActivity } = require('../middleware/auth');
const logger = require('../utils/logger');

const last = new Map();

function checkSpace() {
  for (const d of getDiskUsage().drives) {
    const before = last.get(d.name) || 'ok';
    if (d.level === before) continue;
    last.set(d.name, d.level);
    const pct = Math.round(d.usedRatio * 100);
    if (d.level === 'ok') {
      logger.info(`${d.name} back below 90% (${pct}% in use)`);
      continue;
    }
    logger.warn(`${d.name} is ${pct}% full${d.level === 'full' ? ': uploads are refused' : ''}`);
    logActivity(null, 'storage_warning', 'system', null, null, { drive: d.name, percent: pct, level: d.level });
  }
}

function startSpaceWatch() {
  checkSpace();
  setInterval(() => {
    try { checkSpace(); } catch (err) { logger.warn('Space check failed', { error: err.message }); }
  }, 15 * 60_000).unref();
}

module.exports = { checkSpace, startSpaceWatch };
