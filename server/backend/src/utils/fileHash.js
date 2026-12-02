'use strict';

const crypto = require('crypto');
const fs = require('fs');
const { pipeline } = require('stream/promises');
const { getDb } = require('../config/database');

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** The file's SHA-256, computed once and kept in files.sha256. */
async function ensureSha(row) {
  if (row.sha256) return row.sha256;
  const sha = await sha256File(row.file_path);
  getDb().prepare('UPDATE files SET sha256 = ? WHERE id = ?').run(sha, row.id);
  row.sha256 = sha;
  return sha;
}

/** A library file (not deleted) with this content, or null. Checks size first, hashes only candidates. */
async function findBySha(size, sha) {
  const rows = getDb().prepare('SELECT * FROM files WHERE is_deleted = 0 AND size_bytes = ?').all(size);
  for (const r of rows) {
    if (!fs.existsSync(r.file_path)) continue;
    if ((await ensureSha(r)) === sha) return r;
  }
  return null;
}

module.exports = { sha256File, ensureSha, findBySha };
