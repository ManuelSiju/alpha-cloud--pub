'use strict';

// Two storage tiers, named by role, never by disk type:
//   hot  (STORAGE_HOT)  new uploads, thumbnails, caches, share copies
//   cold (STORAGE_COLD) files older than ARCHIVE_AFTER_DAYS, finished torrents
// With one path (STORAGE_COLD empty or equal to STORAGE_HOT), or with
// TIERING_ENABLED=false, everything lives under STORAGE_HOT and nothing moves.
// In Docker both paths are always separate mount points, so docker-compose.yml
// passes STORAGE_LAYOUT=single when the host has one path.
// SSD_PATH / HDD_PATH / AUTO_TIERING are still read for older .env files.

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const HOT_BASE = process.env.STORAGE_HOT || process.env.SSD_PATH || '/srv/alpha-cloud/hot';
const COLD_SETTING = process.env.STORAGE_COLD ?? process.env.HDD_PATH ?? '';
const SINGLE_PATH = process.env.STORAGE_LAYOUT === 'single'
  || !COLD_SETTING || path.resolve(COLD_SETTING) === path.resolve(HOT_BASE);
const COLD_BASE = SINGLE_PATH ? HOT_BASE : COLD_SETTING;
const TIERING_SETTING = (process.env.TIERING_ENABLED ?? process.env.AUTO_TIERING ?? 'true') !== 'false';
// Moving files only makes sense between two different filesystems. Decided
// once the folders exist (in Docker both paths are separate mount points even
// when they point at the same host folder).
let TIERING = TIERING_SETTING && !SINGLE_PATH;

const STORAGE_DIRS = {
  hot: {
    photos: path.join(HOT_BASE, 'uploads/photos'),
    videos: path.join(HOT_BASE, 'uploads/videos'),
    documents: path.join(HOT_BASE, 'uploads/documents'),
    temp: path.join(HOT_BASE, 'uploads/temp'),
    thumbnails: path.join(HOT_BASE, 'thumbnails'),
    faceModels: path.join(HOT_BASE, 'cache/face-models'),
    videoPreviews: path.join(HOT_BASE, 'cache/video-previews'),
    torrents: path.join(HOT_BASE, 'torrents/downloading'),
    // Encrypted copies behind public share links; removed when a link ends.
    shares: path.join(HOT_BASE, 'shares'),
  },
  cold: {
    photos: path.join(COLD_BASE, 'archive/photos'),
    videos: path.join(COLD_BASE, 'archive/videos'),
    documents: path.join(COLD_BASE, 'archive/documents'),
    movies: path.join(COLD_BASE, 'media/movies'),
    tv: path.join(COLD_BASE, 'media/tv'),
    music: path.join(COLD_BASE, 'media/music'),
  },
};

async function initializeStorage() {
  const allDirs = [
    ...Object.values(STORAGE_DIRS.hot),
    ...Object.values(STORAGE_DIRS.cold),
  ];

  for (const dir of allDirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      logger.warn(`Could not create directory ${dir}: ${err.message}`);
    }
  }

  if (TIERING) {
    const hot = driveInfo(HOT_BASE);
    const cold = driveInfo(COLD_BASE);
    if (hot && cold && hot.dev === cold.dev) {
      TIERING = false;
      logger.info('STORAGE_HOT and STORAGE_COLD are on the same filesystem: tiering off');
    }
  }

  logger.info('Storage directories initialized', {
    hot: HOT_BASE,
    cold: SINGLE_PATH ? '(same as hot)' : COLD_BASE,
    tiering: TIERING,
  });
}

function getStoragePath(type, location = 'hot') {
  const dirs = STORAGE_DIRS[location];
  return dirs[type] || dirs.documents;
}

function driveInfo(dir) {
  try {
    const s = fs.statfsSync(dir);
    return { dev: fs.statSync(dir).dev, totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

/** Adds usedRatio and level: 'warning' from 90% in use, 'full' from 95% (uploads stop). */
function withLevel(d) {
  const usedRatio = d.totalBytes ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0;
  const level = usedRatio >= 0.95 ? 'full' : usedRatio >= 0.9 ? 'warning' : 'ok';
  return { ...d, usedRatio: Math.round(usedRatio * 1000) / 1000, level };
}

// Real capacity of the filesystems behind STORAGE_HOT and STORAGE_COLD. When
// both paths sit on the same filesystem, it is counted once.
function getDiskUsage() {
  const hot = driveInfo(HOT_BASE);
  const cold = SINGLE_PATH ? null : driveInfo(COLD_BASE);
  const drives = [];
  if (hot) drives.push(withLevel({ name: 'hot', totalBytes: hot.totalBytes, freeBytes: hot.freeBytes }));
  if (cold && (!hot || cold.dev !== hot.dev)) {
    drives.push(withLevel({ name: 'cold', totalBytes: cold.totalBytes, freeBytes: cold.freeBytes }));
  }
  return {
    totalBytes: drives.reduce((n, d) => n + d.totalBytes, 0),
    freeBytes: drives.reduce((n, d) => n + d.freeBytes, 0),
    drives,
    // Only meaningful when two paths are configured: false means both are on one filesystem.
    coldSeparate: drives.length === 2,
    singlePath: SINGLE_PATH,
    tiering: TIERING,
    level: drives.some((d) => d.level === 'full') ? 'full' : drives.some((d) => d.level === 'warning') ? 'warning' : 'ok',
  };
}

function getHotBase() { return HOT_BASE; }
function getColdBase() { return COLD_BASE; }
function tieringEnabled() { return TIERING; }
function isSinglePath() { return SINGLE_PATH; }
module.exports = { initializeStorage, getStoragePath, getHotBase, getColdBase, getDiskUsage, tieringEnabled, isSinglePath };
