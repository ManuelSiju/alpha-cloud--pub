'use strict';

const fs = require('fs');
const File = require('../models/File');
const { generateThumbnail } = require('./thumbnailGenerator');
const { extractMetadata } = require('./videoProcessor');
const { processPhotoFaces } = require('./faceRecognition');
const logger = require('../utils/logger');
const { getDb } = require('../config/database');

/**
 * Job "process_file": everything slow that used to happen inside the upload
 * request. Safe to run twice: finished steps are skipped.
 */
async function processFile({ fileId }) {
  const file = File.findById(fileId);
  if (!file) return; // deleted before we got to it
  if (!fs.existsSync(file.file_path)) {
    throw new Error(`File missing on disk: ${file.file_path}`);
  }

  const metadata = { ...(JSON.parse(file.metadata || '{}')) };
  let thumbnailPath = file.thumbnail_path;

  if (!thumbnailPath || !fs.existsSync(thumbnailPath)) {
    try {
      thumbnailPath = await generateThumbnail(file.file_path, file.file_type);
    } catch (err) {
      // A broken or unusual file should not block metadata and faces.
      logger.warn('Thumbnail generation failed', { fileId, error: err.message });
    }
  }

  if (file.file_type === 'video' && metadata.duration === undefined) {
    try {
      Object.assign(metadata, await extractMetadata(file.file_path));
    } catch (err) {
      logger.warn('Video metadata failed', { fileId, error: err.message });
    }
  }

  File.updateProcessing(fileId, { thumbnailPath, metadata: { ...metadata, processed: true } });
  if (file.file_type === 'photo') {
    await scanFaces({ fileId });
  }
}

/**
 * Job "scan_faces" (also the last step of process_file): face recognition for
 * one photo, once. Rescans of the whole library use this at low priority.
 */
async function scanFaces({ fileId }) {
  const file = File.findById(fileId);
  if (!file || file.file_type !== 'photo') return;
  const metadata = JSON.parse(file.metadata || '{}');
  if (metadata.facesScanned) return;
  // An interrupted earlier run may already have stored this photo's faces.
  let scanned = !!getDb().prepare('SELECT 1 FROM faces WHERE file_id = ? LIMIT 1').get(fileId);
  if (!scanned) {
    if (!fs.existsSync(file.file_path)) throw new Error(`File missing on disk: ${file.file_path}`);
    scanned = await processPhotoFaces(fileId, file.file_path);
  }
  if (scanned) {
    const latest = JSON.parse(File.findById(fileId)?.metadata || '{}');
    File.updateProcessing(fileId, {
      thumbnailPath: File.findById(fileId)?.thumbnail_path,
      metadata: { ...latest, facesScanned: true },
    });
  }
}

/**
 * Job "disk_thumb": a preview of an image (or a frame of a video) on a
 * plug-in disk, for the browser and its full-screen viewer.
 * Runs in the worker with a time limit and a pixel limit (huge or hostile
 * images fail instead of eating memory).
 */
const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i;

async function diskThumb({ src, dest, max = 320 }) {
  const path = require('path');
  const { getStoragePath } = require('../config/storage');
  const mounts = process.env.ALPHA_DISK_MOUNTS || '/run/alpha-cloud/disks';
  const cacheDir = path.join(getStoragePath('thumbnails', 'hot'), 'disks');
  if (!path.resolve(src).startsWith(mounts + path.sep) || !path.resolve(dest).startsWith(cacheDir + path.sep)) {
    throw new Error('disk_thumb: path outside the allowed folders');
  }
  if (![320, 512, 1600].includes(max)) throw new Error('disk_thumb: unsupported size');
  const st = fs.lstatSync(src);
  if (!st.isFile() || st.size > 60 * 1024 * 1024) return;
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmp = `${dest}.part.jpg`;
  if (VIDEO.test(src)) {
    const { ffmpeg } = require('../utils/ffmpeg');
    const grab = (seconds) => ffmpeg(['-ss', String(seconds), '-i', src, '-frames:v', '1',
      '-vf', `scale='min(${max},iw)':-2`, '-q:v', '3', tmp]);
    // Two seconds in skips black intro frames; short clips fall back to the first one.
    await grab(2).catch(() => {});
    if (!fs.existsSync(tmp)) await grab(0);
    if (!fs.existsSync(tmp)) throw new Error('disk_thumb: no video frame');
    fs.renameSync(tmp, dest);
    return;
  }
  const sharp = require('sharp');
  const { withReadableImage } = require('../utils/imageInput');
  sharp.cache(false);
  sharp.concurrency(1);
  await withReadableImage(src, (input) => sharp(input, { limitInputPixels: 60_000_000, failOn: 'error' })
    .timeout({ seconds: 20 })
    .rotate()
    .resize(max, max, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: max > 512 ? 82 : 75 })
    .toFile(tmp));
  fs.renameSync(tmp, dest);
}

const handlers = {
  disk_thumb: diskThumb,
  process_file: processFile,
  scan_faces: scanFaces,
};

module.exports = { handlers, processFile, scanFaces, diskThumb };
