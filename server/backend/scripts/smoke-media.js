'use strict';
// Runs inside the Docker image: checks ffmpeg/ffprobe, sharp, heif-convert
// and the thumbnail pipeline end to end on generated media.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'media-smoke-'));
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');

const src = path.join(__dirname, '..', 'src');
const { ffmpeg } = require(path.join(src, 'utils/ffmpeg'));
const { initializeStorage } = require(path.join(src, 'config/storage'));
const { extractMetadata } = require(path.join(src, 'services/videoProcessor'));
const { generateThumbnail } = require(path.join(src, 'services/thumbnailGenerator'));
const { execFileSync } = require('child_process');

(async () => {
  await initializeStorage();
  const video = path.join(tmp, 'clip.mp4');
  const image = path.join(tmp, 'photo.png');
  // 1-second clip: shorter than the 2s thumbnail offset, exercising the fallback.
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-pix_fmt', 'yuv420p', video]);
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=800x600', '-frames:v', '1', image]);

  const meta = await extractMetadata(video);
  if (!(meta.duration > 0 && meta.video.width === 640)) throw new Error(`bad metadata ${JSON.stringify(meta)}`);

  for (const [file, type] of [[video, 'video'], [image, 'photo']]) {
    const thumb = await generateThumbnail(file, type);
    if (!thumb || !fs.statSync(thumb).size) throw new Error(`no ${type} thumbnail`);
  }

  // HEIC (phones) and BMP go through utils/imageInput. heif-enc needs an
  // HEVC encoder, which may be missing; heif-convert itself must be there.
  const onPath = (bin) => (process.env.PATH || '').split(':').some((d) => fs.existsSync(path.join(d, bin)));
  if (!onPath('heif-convert')) throw new Error('heif-convert missing (libheif-examples)');
  const bmp = path.join(tmp, 'old.bmp');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x240', '-frames:v', '1', bmp]);
  const types = [[bmp, 'bmp']];
  const heic = path.join(tmp, 'phone.heic');
  try {
    execFileSync('heif-enc', ['-q', '50', '-o', heic, path.join(tmp, 'photo.png')], { stdio: 'ignore' });
    types.push([heic, 'heic']);
  } catch {
    console.log('heif-enc unavailable here; HEIC checked by heif-convert being installed');
  }
  for (const [file, kind] of types) {
    const thumb = await generateThumbnail(file, 'photo');
    if (!thumb || !fs.statSync(thumb).size) throw new Error(`no ${kind} thumbnail`);
  }

  console.log('Media smoke test passed:', { duration: meta.duration, fps: meta.video.fps });
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((err) => {
  console.error('Media smoke test FAILED:', err.message);
  process.exit(1);
});
