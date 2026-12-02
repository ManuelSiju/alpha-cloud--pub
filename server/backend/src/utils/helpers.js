'use strict';

const path = require('path');
const crypto = require('crypto');

function generateFilename(originalName) {
  const ext = path.extname(originalName).toLowerCase();
  const hash = crypto.randomBytes(16).toString('hex');
  const timestamp = Date.now();
  return `${timestamp}-${hash}${ext}`;
}

function classifyFileType(mimeType) {
  if (!mimeType) return 'document';
  if (mimeType.startsWith('image/')) return 'photo';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
}

function paginate(page = 1, limit = 50) {
  const safePage = Math.max(1, parseInt(page) || 1);
  const safeLimit = Math.min(Math.max(1, parseInt(limit) || 50), 200);
  return { offset: (safePage - 1) * safeLimit, limit: safeLimit };
}

function parseJsonSafe(str, fallback = {}) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

// SQLite CURRENT_TIMESTAMP is UTC as "YYYY-MM-DD HH:MM:SS", which some JS
// engines (Hermes) cannot parse. Return ISO 8601 with an explicit Z instead.
function toIsoUtc(value) {
  if (!value) return null;
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
}

function euclideanDistance(a, b) {
  if (a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function hashPin(pin) {
  const salt = process.env.PIN_SALT || 'alpha-cloud-salt-change-in-production';
  return crypto.pbkdf2Sync(pin, salt, 100_000, 64, 'sha512').toString('hex');
}

module.exports = {
  generateFilename,
  classifyFileType,
  paginate,
  parseJsonSafe,
  toIsoUtc,
  euclideanDistance,
  hashPin,
};
