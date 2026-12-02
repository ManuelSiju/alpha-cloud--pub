'use strict';

const path = require('path');
const fs = require('fs');
const Face = require('../models/Face');
const { euclideanDistance } = require('../utils/helpers');
const logger = require('../utils/logger');
const { getDb } = require('../config/database');

// face-api descriptors are compared by Euclidean distance; 0.6 is the
// library's standard "same person" cut-off (lower = stricter).
const FACE_DISTANCE_THRESHOLD = 0.6;
const MODELS_PATH = process.env.FACE_MODELS_PATH || path.join(__dirname, '../../data/face-models');
const ENABLED = process.env.FACE_RECOGNITION !== 'false';

let faceapi = null;
let canvas = null;
let modelsLoaded = false;
let loadAttempted = false;

async function loadModels() {
  if (modelsLoaded || loadAttempted || !ENABLED) return;
  loadAttempted = true;
  try {
    if (!fs.existsSync(MODELS_PATH)) {
      logger.warn('Face models directory not found. Skipping face recognition.', { path: MODELS_PATH });
      return;
    }

    // Node build of @vladmandic/face-api uses @tensorflow/tfjs-node as its backend.
    faceapi = require('@vladmandic/face-api');
    canvas = require('canvas');
    faceapi.env.monkeyPatch({
      Canvas: canvas.Canvas,
      Image: canvas.Image,
      ImageData: canvas.ImageData,
    });

    await faceapi.nets.ssdMobilenetv1.loadFromDisk(MODELS_PATH);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(MODELS_PATH);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(MODELS_PATH);

    modelsLoaded = true;
    logger.info('Face recognition models loaded');
  } catch (err) {
    logger.warn('Face recognition unavailable', { error: err.message });
  }
}

// Detection runs on an upright copy no larger than this. Phones store portrait
// photos sideways with an EXIF rotation flag that canvas ignores, and full
// 50 MP images are slow and memory hungry; neither helps detection.
const DETECT_MAX_DIMENSION = 1600;

/**
 * Decides who each face in ONE photo is.
 * - A face joins the closest known person (distance under the threshold).
 * - A person appears at most once per photo: if two faces both resemble the
 *   same person (siblings, parent and child, a mirror), the closer one gets
 *   that person and the other is matched to its next best, or a new person.
 * - Faces nobody resembles each become a separate new person.
 *
 * @param {number[][]} faces descriptors of the faces in this photo
 * @param {{person_id:number, embedding:number[]}[]} known faces already grouped
 * @param {number} nextPersonId first free person id
 * @returns {number[]} a person id for each face, in order
 */
function assignPeople(faces, known, nextPersonId) {
  // Closest distance from each face to each known person.
  const candidates = [];
  faces.forEach((descriptor, faceIndex) => {
    const best = new Map();
    for (const k of known) {
      if (!k.person_id || !k.embedding || k.embedding.length !== descriptor.length) continue;
      const d = euclideanDistance(descriptor, k.embedding);
      if (d < FACE_DISTANCE_THRESHOLD && d < (best.get(k.person_id) ?? Infinity)) best.set(k.person_id, d);
    }
    for (const [personId, distance] of best) candidates.push({ faceIndex, personId, distance });
  });

  // Closest pairs first, each face and each person used once.
  candidates.sort((a, b) => a.distance - b.distance);
  const result = new Array(faces.length).fill(null);
  const usedPeople = new Set();
  for (const c of candidates) {
    if (result[c.faceIndex] !== null || usedPeople.has(c.personId)) continue;
    result[c.faceIndex] = c.personId;
    usedPeople.add(c.personId);
  }

  let next = nextPersonId;
  return result.map((personId) => personId ?? next++);
}

// Known faces, kept in memory so each photo doesn't re-read and re-parse every
// face ever found (that grows with the library). Reloaded only when another
// process changed the database (SQLite's data_version moves), e.g. a merge or
// "Not this person" in the app; faces this worker adds are appended directly.
let knownCache = null;

function knownFaces() {
  const version = getDb().pragma('data_version', { simple: true });
  if (!knownCache || knownCache.version !== version) {
    knownCache = {
      version,
      faces: Face.getAllEmbeddings().map((f) => ({ person_id: f.person_id, embedding: Float32Array.from(f.embedding) })),
    };
  }
  return knownCache.faces;
}

/**
 * Finds and groups the faces in one photo. Returns true if the photo was
 * scanned (even with no faces), false if face recognition isn't available.
 */
async function processPhotoFaces(fileId, imagePath) {
  if (!ENABLED) return false;

  try {
    await loadModels();
    if (!modelsLoaded) return false;

    const sharp = require('sharp');
    const { withReadableImage } = require('../utils/imageInput');
    const { data, info } = await withReadableImage(imagePath, (src) => sharp(src)
      .rotate()
      .resize(DETECT_MAX_DIMENSION, DETECT_MAX_DIMENSION, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true }));
    const img = await canvas.loadImage(data);
    const canvasEl = canvas.createCanvas(img.width, img.height);
    canvasEl.getContext('2d').drawImage(img, 0, 0);

    const detections = await faceapi
      .detectAllFaces(canvasEl, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!detections.length) return true;

    const descriptors = detections.map((d) => Array.from(d.descriptor));
    // Runs in the single worker process, one photo at a time, so person ids
    // handed out here can't collide with another photo's.
    const known = knownFaces();
    const personIds = assignPeople(descriptors, known, Face.getNextPersonId());

    detections.forEach((detection, i) => {
      const box = detection.detection.box;
      Face.create({
        fileId,
        personId: personIds[i],
        // Stored as fractions of the upright image, independent of its size.
        boundingBox: {
          x: box.x / info.width,
          y: box.y / info.height,
          width: box.width / info.width,
          height: box.height / info.height,
        },
        embedding: descriptors[i],
        confidence: detection.detection.score,
      });
    });

    descriptors.forEach((d, i) => known.push({ person_id: personIds[i], embedding: Float32Array.from(d) }));
    logger.info('Faces processed', { fileId, count: detections.length });
    return true;
  } catch (err) {
    logger.warn('Face processing error', { fileId, error: err.message });
    return true; // an unreadable photo counts as scanned, so rescans skip it
  }
}

module.exports = { processPhotoFaces, assignPeople, FACE_DISTANCE_THRESHOLD };
