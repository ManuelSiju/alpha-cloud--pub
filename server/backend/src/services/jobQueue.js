'use strict';

// A small, durable job queue (Celery-style) on top of SQLite.
//
// The API process only enqueues jobs; a separate worker process (worker.js)
// claims and runs them one at a time. Jobs survive restarts, failed jobs are
// retried with exponential backoff, and jobs left "running" by a crash are
// put back in the queue when the worker starts.

const { getDb } = require('../config/database');
const { parseJsonSafe } = require('../utils/helpers');

const BACKOFF_BASE_SECONDS = 30;
const BACKOFF_MAX_SECONDS = 60 * 60;

function enqueue(type, payload = {}, { maxAttempts = 5, delaySeconds = 0, priority = 0 } = {}) {
  const result = getDb().prepare(`
    INSERT INTO jobs (type, payload, max_attempts, run_after, priority)
    VALUES (?, ?, ?, datetime('now', ?), ?)
  `).run(type, JSON.stringify(payload), maxAttempts, `+${Math.max(0, Math.floor(delaySeconds))} seconds`, priority);
  return result.lastInsertRowid;
}

/** Enqueues many jobs in one transaction (thousands for a rescan). */
function enqueueMany(type, payloads, options = {}) {
  getDb().transaction(() => payloads.forEach((p) => enqueue(type, p, options)))();
  return payloads.length;
}

/** Atomically takes the oldest due job, or returns null. */
function claimNext() {
  const row = getDb().prepare(`
    UPDATE jobs
    SET status = 'running', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = (
      SELECT id FROM jobs
      WHERE status = 'queued' AND run_after <= datetime('now')
      ORDER BY priority DESC, run_after, id
      LIMIT 1
    )
    RETURNING *
  `).get();
  return row ? { ...row, payload: parseJsonSafe(row.payload) } : null;
}

function complete(id) {
  getDb().prepare(
    "UPDATE jobs SET status = 'done', last_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(id);
}

function backoffSeconds(attempts) {
  return Math.min(BACKOFF_BASE_SECONDS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_SECONDS);
}

/** Requeues with backoff, or marks failed once attempts run out. Returns the new status. */
function fail(job, error) {
  const message = String(error?.message || error).slice(0, 1000);
  const finalFailure = job.attempts >= job.max_attempts;
  getDb().prepare(`
    UPDATE jobs
    SET status = ?, last_error = ?, run_after = datetime('now', ?), updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    finalFailure ? 'failed' : 'queued',
    message,
    `+${finalFailure ? 0 : backoffSeconds(job.attempts)} seconds`,
    job.id,
  );
  return finalFailure ? 'failed' : 'queued';
}

/**
 * Puts jobs interrupted by a crash or restart back in the queue. A job that
 * already used all its attempts is marked failed instead, so one file that
 * crashes the worker can't make it restart forever.
 */
function recoverInterrupted() {
  const db = getDb();
  db.prepare(`UPDATE jobs SET status = 'failed', last_error = COALESCE(last_error, 'Interrupted too many times'),
    updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND attempts >= max_attempts`).run();
  return db.prepare(
    "UPDATE jobs SET status = 'queued', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'"
  ).run().changes;
}

/** Deletes finished jobs older than `days` so the table stays small. */
function prune(days = 7) {
  return getDb().prepare(
    `DELETE FROM jobs WHERE status IN ('done', 'failed') AND updated_at < datetime('now', ?)`
  ).run(`-${parseInt(days, 10)} days`).changes;
}

function counts() {
  const rows = getDb().prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all();
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

module.exports = { enqueue, enqueueMany, claimNext, complete, fail, recoverInterrupted, prune, counts, backoffSeconds };
