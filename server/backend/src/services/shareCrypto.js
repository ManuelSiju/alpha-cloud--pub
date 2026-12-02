'use strict';

// Encryption for public share links.
//
// Each shared file is stored as an encrypted copy: AES-256-GCM in 64 KiB
// pieces, each with its own authentication tag (the "STREAM" construction).
// Pieces can be decrypted on their own, so a browser can seek in a video, and
// a piece that was changed, swapped, reordered or cut off fails to decrypt.
//
//   nonce(piece i) = 7 random bytes (per file) | i as 4 bytes | 1 if last piece else 0
//
// The random 256-bit data key of a link is never stored as is. It is wrapped
// (AES-256-GCM) with a key derived from the link's 6-digit PIN *and* the
// server's SHARE_SECRET, so the database alone isn't enough to open a link,
// and neither is the PIN without this server.

const crypto = require('crypto');
const fs = require('fs');
const { Transform, Readable } = require('stream');

const CHUNK = 64 * 1024;
const TAG = 16;
const PREFIX = 7;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

let secretCache = null;
/** True when a real SHARE_SECRET is set (production needs one for links to work). */
function hasSecret() {
  const raw = process.env.SHARE_SECRET || '';
  return raw.length >= 32 && !raw.startsWith('change-this');
}

/** SHARE_SECRET as bytes. Outside production a missing secret gets a per-process one. */
function serverSecret() {
  if (secretCache) return secretCache;
  const raw = process.env.SHARE_SECRET || '';
  if (hasSecret()) {
    secretCache = crypto.createHash('sha256').update(raw).digest();
  } else if (process.env.NODE_ENV === 'production') {
    throw new Error('SHARE_SECRET is not set (run: make env)');
  } else {
    secretCache = crypto.randomBytes(32);
  }
  return secretCache;
}

function hkdf(ikm, info, salt = serverSecret()) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));
}

// --- PIN ------------------------------------------------------------------

/** A random 6-digit PIN, e.g. "042917". */
function newPin() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

// scrypt is deliberately slow; at most two run at once so PIN guesses can't
// use up the CPU (attempts are rate limited before they get here too).
let running = 0;
const waiting = [];
async function limited(fn) {
  if (running >= 2) await new Promise((resolve) => waiting.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function scrypt(pin, salt) {
  return limited(() => new Promise((resolve, reject) => {
    crypto.scrypt(pin, salt, 64, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  }));
}

/** What gets stored for a PIN: a verifier and the key that wraps the data key. */
async function derive(pin, salt) {
  const out = await scrypt(pin, salt);
  const verifier = crypto.createHmac('sha256', serverSecret()).update(out.subarray(0, 32)).digest();
  const kek = hkdf(out.subarray(32), 'alpha-cloud share kek');
  return { verifier, kek };
}

function seal(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(aad);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]);
}

function open(key, sealed, aad) {
  if (!Buffer.isBuffer(sealed) || sealed.length < 12 + TAG) throw new Error('bad sealed data');
  const d = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  if (aad) d.setAAD(aad);
  d.setAuthTag(sealed.subarray(sealed.length - TAG));
  return Buffer.concat([d.update(sealed.subarray(12, sealed.length - TAG)), d.final()]);
}

/** New link secrets: { pin, salt, verifier, wrappedKey, dataKey }. */
async function newLinkSecrets(shareAad) {
  const pin = newPin();
  const salt = crypto.randomBytes(16);
  const dataKey = crypto.randomBytes(32);
  const { verifier, kek } = await derive(pin, salt);
  return { pin, salt, verifier, wrappedKey: seal(kek, dataKey, shareAad), dataKey };
}

/** The data key if the PIN is right, else null. Constant-time comparison. */
async function unlock(pin, { salt, verifier, wrappedKey }, shareAad) {
  if (!/^\d{6}$/.test(String(pin))) return null;
  const derived = await derive(String(pin), salt);
  if (derived.verifier.length !== verifier.length || !crypto.timingSafeEqual(derived.verifier, verifier)) {
    return null;
  }
  try {
    return open(derived.kek, wrappedKey, shareAad);
  } catch {
    return null;
  }
}

// --- Browser session --------------------------------------------------------

const sessionKey = () => hkdf(Buffer.from('session'), 'alpha-cloud share session');

/** Opaque cookie value carrying the data key, sealed with the server secret. */
function makeSession(shareId, dataKey, expiresAtMs) {
  const plain = Buffer.from(JSON.stringify({ s: shareId, k: dataKey.toString('base64'), e: expiresAtMs }));
  return seal(sessionKey(), plain, Buffer.from('session')).toString('base64url');
}

/** The data key from a cookie for this share, or null (wrong share, expired, forged). */
function readSession(value, shareId, now = Date.now()) {
  if (typeof value !== 'string' || value.length > 512) return null;
  try {
    const data = JSON.parse(open(sessionKey(), Buffer.from(value, 'base64url'), Buffer.from('session')).toString());
    if (data.s !== shareId || !(data.e > now)) return null;
    const key = Buffer.from(data.k, 'base64');
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

// --- Files --------------------------------------------------------------------

function nonce(prefix, index, last) {
  const n = Buffer.alloc(12);
  prefix.copy(n, 0);
  n.writeUInt32BE(index, PREFIX);
  n[11] = last ? 1 : 0;
  return n;
}

function chunkCount(size) {
  return Math.max(1, Math.ceil(size / CHUNK));
}

/** Size of the encrypted copy of a `size`-byte file. */
function encryptedSize(size) {
  return size + chunkCount(size) * TAG;
}

/** Transform: plaintext in, encrypted pieces out. Holds one piece back so the last one is marked. */
function encryptStream(key, prefix) {
  let pending = Buffer.alloc(0);
  let index = 0;
  const sealPiece = (piece, last) => {
    const c = crypto.createCipheriv('aes-256-gcm', key, nonce(prefix, index++, last));
    return Buffer.concat([c.update(piece), c.final(), c.getAuthTag()]);
  };
  return new Transform({
    transform(data, _enc, done) {
      pending = Buffer.concat([pending, data]);
      // Keep at least one full piece (or less) until we know whether more follows.
      while (pending.length > CHUNK) {
        this.push(sealPiece(pending.subarray(0, CHUNK), false));
        pending = pending.subarray(CHUNK);
      }
      done();
    },
    flush(done) {
      this.push(sealPiece(pending, true));
      done();
    },
  });
}

/** Encrypts a file to `dest`. Resolves with the random nonce prefix. */
async function encryptFile(src, dest, key) {
  const prefix = crypto.randomBytes(PREFIX);
  const { pipeline } = require('stream/promises');
  await pipeline(fs.createReadStream(src), encryptStream(key, prefix), fs.createWriteStream(dest, { mode: 0o600 }));
  return prefix;
}

/**
 * Readable of plaintext bytes start..end (inclusive) of an encrypted copy of a
 * `size`-byte file. Only the pieces covering the range are read and checked.
 */
function decryptRange(path, key, prefix, size, start = 0, end = size - 1) {
  const total = chunkCount(size);
  async function* pieces() {
    if (size === 0) {
      const fd = await fs.promises.open(path, 'r');
      try {
        const buf = Buffer.alloc(TAG);
        await fd.read(buf, 0, TAG, 0);
        const d = crypto.createDecipheriv('aes-256-gcm', key, nonce(prefix, 0, true));
        d.setAuthTag(buf);
        d.final();
      } finally {
        await fd.close();
      }
      return;
    }
    const first = Math.floor(start / CHUNK);
    const last = Math.floor(end / CHUNK);
    const fd = await fs.promises.open(path, 'r');
    try {
      for (let i = first; i <= last; i++) {
        const plainLen = i === total - 1 ? size - i * CHUNK : CHUNK;
        const buf = Buffer.alloc(plainLen + TAG);
        const { bytesRead } = await fd.read(buf, 0, buf.length, i * (CHUNK + TAG));
        if (bytesRead !== buf.length) throw new Error('Encrypted copy is truncated');
        const d = crypto.createDecipheriv('aes-256-gcm', key, nonce(prefix, i, i === total - 1));
        d.setAuthTag(buf.subarray(plainLen));
        const plain = Buffer.concat([d.update(buf.subarray(0, plainLen)), d.final()]);
        const from = i === first ? start - i * CHUNK : 0;
        const to = i === last ? end - i * CHUNK + 1 : plain.length;
        yield plain.subarray(from, to);
      }
    } finally {
      await fd.close();
    }
  }
  return Readable.from(pieces(), { objectMode: false });
}

module.exports = {
  CHUNK,
  newPin,
  newLinkSecrets,
  unlock,
  makeSession,
  readSession,
  encryptFile,
  encryptStream,
  decryptRange,
  encryptedSize,
  serverSecret,
  hasSecret,
  _resetSecretForTests: () => { secretCache = null; },
};
