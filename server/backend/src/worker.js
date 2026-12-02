'use strict';

// Background worker: runs queued jobs one at a time in its own process, so
// heavy work (thumbnails, ffmpeg, face recognition) never slows down the API
// and many uploads at once never run many face scans at once.
// Started and restarted by server.js; can also run on its own: node src/worker.js

require('dotenv').config();
const { initializeDatabase, closeDatabase, getDb } = require('./config/database');
const { initializeStorage } = require('./config/storage');
const queue = require('./services/jobQueue');
const logger = require('./utils/logger');

const IDLE_POLL_MS = 1000;
// Longest a single job may take (a corrupt file, a stuck decoder).
const JOB_TIMEOUT_MS = parseInt(process.env.JOB_TIMEOUT_MS, 10) || 15 * 60 * 1000;

class JobTimeout extends Error {}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new JobTimeout(`Job took longer than ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;
// Start fresh now and then: long rescans can't slowly pile up memory in the
// image and face libraries. The server restarts the worker at once.
const RESTART_AFTER_JOBS = 1000;

let stopping = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs one job if one is due. Returns true when it did any work.
 * onStuck is called if the job times out; the real worker exits there,
 * because the stuck work can't be cancelled from inside the process.
 */
async function runOnce(handlers, onStuck = () => {}, timeoutMs = JOB_TIMEOUT_MS) {
  const job = queue.claimNext();
  if (!job) return false;
  const handler = handlers[job.type];
  const started = Date.now();
  try {
    if (!handler) throw new Error(`No handler for job type ${job.type}`);
    await withTimeout(handler(job.payload), timeoutMs);
    queue.complete(job.id);
    logger.info('Job done', { id: job.id, type: job.type, ms: Date.now() - started });
  } catch (err) {
    const status = queue.fail(job, err);
    logger.warn('Job failed', { id: job.id, type: job.type, attempt: job.attempts, status, error: err.message });
    if (err instanceof JobTimeout) onStuck(job);
  }
  return true;
}

async function main() {
  await initializeDatabase();
  await initializeStorage();
  // Loaded after the database: the handlers pull in face recognition and ffmpeg.
  const { handlers } = require('./services/fileProcessing');
  const { pruneStaleUploads } = require('./routes/uploads');
  const { purgeExpired } = require('./services/trash');

  const recovered = queue.recoverInterrupted();
  if (recovered) logger.info('Requeued interrupted jobs', { count: recovered });
  logger.info('Worker started', { pending: queue.counts() });

  let lastPrune = 0;
  let jobsDone = 0;
  while (!stopping) {
    if (jobsDone >= RESTART_AFTER_JOBS) {
      logger.info('Worker restarting after a long run', { jobs: jobsDone });
      break;
    }
    if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
      queue.prune(7);
      pruneStaleUploads();
      purgeExpired();
      // The Activity Log keeps half a year of history.
      getDb().prepare("DELETE FROM activity_log WHERE timestamp < datetime('now', '-180 days')").run();
      lastPrune = Date.now();
    }
    const worked = await runOnce(handlers, (job) => {
      // The server restarts the worker; the job retries later or is marked failed.
      logger.error('Job stuck; restarting worker', { id: job.id, type: job.type });
      process.exit(1);
    });
    if (worked) jobsDone++;
    else await sleep(IDLE_POLL_MS);
  }
  closeDatabase();
  process.exit(0);
}

// Finish the current job, then exit. A job cut off by a hard kill is requeued on next start.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => { stopping = true; });
}
process.on('disconnect', () => { stopping = true; });

if (require.main === module) {
  main().catch((err) => {
    logger.error('Worker crashed', { error: err.message, stack: err.stack });
    process.exit(1);
  });
}

module.exports = { runOnce };
