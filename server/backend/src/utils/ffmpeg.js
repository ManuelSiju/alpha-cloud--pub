'use strict';

// Thin promise wrappers around the ffmpeg/ffprobe binaries. execFile passes
// arguments directly (no shell), so file names cannot inject commands.
const { execFile } = require('child_process');

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const TIMEOUT_MS = 5 * 60 * 1000;

function run(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || '').trim().split('\n').slice(-3).join(' | ');
        reject(new Error(`${bin} failed: ${detail || err.message}`));
        return;
      }
      resolve(stdout);
    });
  });
}

async function probe(filePath) {
  const out = await run(FFPROBE, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath,
  ]);
  return JSON.parse(out);
}

function ffmpeg(args) {
  return run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
}

module.exports = { probe, ffmpeg };
