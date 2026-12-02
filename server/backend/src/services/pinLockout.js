'use strict';

// Per-user brute-force protection for 4-digit PINs.
// After FREE_ATTEMPTS failures, each further failure locks the user out for
// BASE_LOCK_MS, doubling each time, capped at MAX_LOCK_MS. State is in memory,
// so a server restart clears it (acceptable for a single-instance home server).

const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30 * 1000;
const MAX_LOCK_MS = 60 * 60 * 1000;

const state = new Map(); // userId -> { failures, lockedUntil }

function getRetryAfterSeconds(userId, now = Date.now()) {
  const entry = state.get(userId);
  if (!entry || entry.lockedUntil <= now) return 0;
  return Math.ceil((entry.lockedUntil - now) / 1000);
}

function recordFailure(userId, now = Date.now()) {
  const entry = state.get(userId) || { failures: 0, lockedUntil: 0 };
  entry.failures += 1;
  if (entry.failures >= FREE_ATTEMPTS) {
    const exponent = entry.failures - FREE_ATTEMPTS;
    entry.lockedUntil = now + Math.min(BASE_LOCK_MS * 2 ** exponent, MAX_LOCK_MS);
  }
  state.set(userId, entry);
  return {
    attemptsRemaining: Math.max(FREE_ATTEMPTS - entry.failures, 0),
    retryAfterSeconds: getRetryAfterSeconds(userId, now),
  };
}

function recordSuccess(userId) {
  state.delete(userId);
}

function reset() {
  state.clear();
}

module.exports = { getRetryAfterSeconds, recordFailure, recordSuccess, reset, FREE_ATTEMPTS };
