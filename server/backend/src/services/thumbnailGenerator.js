'use strict';

const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const { ffmpeg } = require('../utils/ffmpeg');
const { withReadableImage } = require('../utils/imageInput');
const { getStoragePath } = require('../config/storage');
const { generateFilename } = require('../utils/helpers');
const logger = require('../utils/logger');

const THUMBNAIL_SIZE = parseInt(process.env.THUMBNAIL_MAX_DIMENSION) || 400;

async function generateThumbnail(filePath, fileType) {
  const thumbnailDir = getStoragePath('thumbnails', 'hot');
  const thumbName = `thumb_${generateFilename(path.basename(filePath))}`.replace(/\.[^.]+$/, '.jpg');
  const thumbPath = path.join(thumbnailDir, thumbName);

  if (fileType === 'photo') {
    // HEIC and BMP go through a temporary JPEG (utils/imageInput).
    await withReadableImage(filePath, (src) => sharp(src)
      .rotate()
      .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, progressive: true })
      .toFile(thumbPath));
    return thumbPath;
  }

  if (fileType === 'video') {
    return generateVideoThumbnail(filePath, thumbPath);
  }

  return null;
}

async function generateVideoThumbnail(videoPath, thumbPath) {
  const grab = (seconds) => ffmpeg([
    '-ss', String(seconds), '-i', videoPath,
    '-frames:v', '1', '-vf', `scale=${THUMBNAIL_SIZE}:-2`, thumbPath,
  ]);

  try {
    // Two seconds in skips black intro frames; very short clips fall back to the first frame.
    await grab(2);
    if (!fs.existsSync(thumbPath)) await grab(0);
    if (!fs.existsSync(thumbPath)) throw new Error('ffmpeg produced no frame');
    return thumbPath;
  } catch (err) {
    logger.warn('Video thumbnail failed', { error: err.message });
    throw err;
  }
}

module.exports = { generateThumbnail };
