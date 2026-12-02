'use strict';

// sharp reads JPEG, PNG, WebP, GIF, AVIF and TIFF itself. Two common kinds it
// can't open are converted to a temporary JPEG first:
//   * HEIC/HEIF (iPhone, Samsung "high efficiency"): needs the HEVC decoder,
//     which sharp's bundled libvips leaves out. heif-convert (libheif) does it.
//   * BMP: not a libvips format. ffmpeg does it.
// Both run as plain argument lists (no shell) with a time limit, in the
// worker or a request that already limits how many run at once.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { ffmpeg } = require('./ffmpeg');

const HEIF_CONVERT = process.env.HEIF_CONVERT_PATH || 'heif-convert';
const TIMEOUT_MS = 60 * 1000;

function head(file, bytes = 32) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

/** 'heif' | 'bmp' | null (null: sharp can try it directly). By content, not name. */
function needsConversion(file) {
  const b = head(file);
  if (b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp'
    && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(b.subarray(8, 12).toString('latin1'))) {
    return 'heif';
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  return null;
}

function heifToJpeg(src, dest) {
  return new Promise((resolve, reject) => {
    execFile(HEIF_CONVERT, ['-q', '92', src, dest], { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, _out, stderr) => {
      if (err) {
        const why = err.code === 'ENOENT' ? 'heif-convert is not installed' : String(stderr || err.message).trim().slice(-200);
        return reject(new Error(`HEIC conversion failed: ${why}`));
      }
      // A file with several pictures (bursts, depth maps) is written as dest-1.jpg, dest-2.jpg…
      if (!fs.existsSync(dest)) {
        const first = dest.replace(/\.jpg$/, '-1.jpg');
        if (fs.existsSync(first)) fs.renameSync(first, dest);
      }
      return fs.existsSync(dest) ? resolve() : reject(new Error('HEIC conversion produced no picture'));
    });
  });
}

/**
 * Runs fn(pathSharpCanRead). For HEIC and BMP that is a temporary JPEG,
 * removed afterwards (with any extra pictures heif-convert wrote).
 */
async function withReadableImage(src, fn) {
  const kind = needsConversion(src);
  if (!kind) return fn(src);
  const base = path.join(os.tmpdir(), `alpha-img-${crypto.randomBytes(8).toString('hex')}`);
  const tmp = `${base}.jpg`;
  try {
    if (kind === 'heif') await heifToJpeg(src, tmp);
    else await ffmpeg(['-i', src, '-frames:v', '1', '-q:v', '2', tmp]);
    return await fn(tmp);
  } finally {
    const dir = path.dirname(base);
    const prefix = path.basename(base);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix)) fs.rmSync(path.join(dir, name), { force: true });
    }
  }
}

module.exports = { withReadableImage, needsConversion };
