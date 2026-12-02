'use strict';

const fs = require('fs');
const path = require('path');
const Face = require('../models/Face');
const Person = require('../models/Person');
const jobQueue = require('../services/jobQueue');
const { getDb } = require('../config/database');
const { getStoragePath } = require('../config/storage');
const { NotFoundError, ValidationError, ForbiddenError, AppError } = require('../utils/errors');
const { logActivity } = require('../middleware/auth');
const logger = require('../utils/logger');

// People (face groups) are shared by the whole family, like the Family Stash:
// anyone can name, merge, hide or correct them, and every change is logged.

function personIdParam(req) {
  const id = parseInt(req.params.personId, 10);
  if (!(id > 0)) throw new ValidationError('Invalid person');
  return id;
}

/** GET /photos/people?view=main|more|hidden */
function listPeople(req, res, next) {
  try {
    const view = ['main', 'more', 'hidden'].includes(req.query.view) ? req.query.view : 'main';
    res.json({ people: Person.list(view, req.user.id), counts: Person.counts() });
  } catch (err) { next(err); }
}

/** GET /photos/people/suggestions — unnamed people seen often ("Who is this?"). */
function suggestions(req, res, next) {
  try {
    res.json({ people: Person.suggestions(req.user.id) });
  } catch (err) { next(err); }
}

/** GET /photos/people/:personId — the person and one row per photo they're in. */
function getPerson(req, res, next) {
  try {
    const personId = personIdParam(req);
    const person = Person.find(personId, req.user.id);
    if (!person) throw new NotFoundError('Person');
    const photos = Face.findByPersonId(personId).map((f) => ({
      faceId: f.id,
      fileId: f.file_id,
      originalName: f.original_name,
      fileType: f.file_type,
    }));
    res.json({ person, photos, total: photos.length });
  } catch (err) { next(err); }
}

/** PATCH /photos/people/:personId { name?, hidden?, isMe? } */
function updatePerson(req, res, next) {
  try {
    const personId = personIdParam(req);
    if (!Person.find(personId, req.user.id)) throw new NotFoundError('Person');
    const { name, hidden, isMe } = req.body || {};
    const patch = {};

    if (name !== undefined) {
      if (name !== null && typeof name !== 'string') throw new ValidationError('Invalid name');
      const clean = typeof name === 'string' ? name.trim().slice(0, 60) : '';
      patch.name = clean || null;
    }
    if (hidden !== undefined) patch.hidden = !!hidden;
    if (isMe !== undefined) {
      const current = getDb().prepare('SELECT user_id FROM people WHERE person_id = ?').get(personId);
      if (isMe) {
        if (current?.user_id && current.user_id !== req.user.id) {
          throw new AppError('This person is already linked to another family member', 409, 'CONFLICT');
        }
        patch.userId = req.user.id;
        patch.unlinkPrevious = true;
        if (patch.name === undefined && !getDb().prepare('SELECT name FROM people WHERE person_id = ?').get(personId)?.name) {
          patch.name = req.user.name;
        }
      } else if (current?.user_id === req.user.id || req.user.role === 'admin') {
        patch.userId = null;
      } else {
        throw new ForbiddenError('Only that family member or an admin can unlink this person');
      }
    }

    // One person per account: releasing the old link and setting the new one
    // happen together, so a crash can never leave you linked to nobody.
    const { unlinkPrevious, ...fields } = patch;
    getDb().transaction(() => {
      if (unlinkPrevious) {
        getDb().prepare('UPDATE people SET user_id = NULL WHERE user_id = ? AND person_id != ?')
          .run(req.user.id, personId);
      }
      Person.update(personId, fields);
    })();
    if (patch.name !== undefined) {
      logActivity(req.user.id, 'name_person', 'person', personId, req, { personName: patch.name });
    }
    if (patch.hidden !== undefined) {
      logActivity(req.user.id, patch.hidden ? 'hide_person' : 'unhide_person', 'person', personId, req, {});
    }
    res.json({ person: Person.find(personId, req.user.id) });
  } catch (err) { next(err); }
}

/** POST /photos/people/:personId/merge { into } — "Same person". */
function mergePeople(req, res, next) {
  try {
    const fromId = personIdParam(req);
    const intoId = parseInt(req.body?.into, 10);
    if (!(intoId > 0) || intoId === fromId) throw new ValidationError('Choose a different person to merge with');
    const from = Person.find(fromId, req.user.id);
    const into = Person.find(intoId, req.user.id);
    if (!from || !into) throw new NotFoundError('Person');
    if (from.linked && into.linked) {
      throw new AppError('Both people are linked to family members; unlink one first', 409, 'CONFLICT');
    }
    Person.merge(fromId, intoId);
    logActivity(req.user.id, 'merge_people', 'person', intoId, req, {
      personName: into.name || from.name, mergedFrom: fromId,
    });
    res.json({ person: Person.find(intoId, req.user.id) });
  } catch (err) { next(err); }
}

/** DELETE /photos/faces/:faceId/person — "Not this person". */
function removeFace(req, res, next) {
  try {
    const face = Face.findById(parseInt(req.params.faceId, 10));
    if (!face || face.is_deleted) throw new NotFoundError('Face');
    Face.detach(face.id);
    logActivity(req.user.id, 'remove_face', 'person', face.person_id, req, { fileId: face.file_id });
    res.json({ success: true, person: face.person_id ? Person.find(face.person_id, req.user.id) : null });
  } catch (err) { next(err); }
}

// Crops decode a whole photo; a screen full of new faces must not run dozens at once.
const CROP_CONCURRENCY = 2;
let cropsRunning = 0;
const cropWaiting = [];
async function withCropSlot(fn) {
  if (cropsRunning >= CROP_CONCURRENCY) await new Promise((resolve) => cropWaiting.push(resolve));
  cropsRunning++;
  try {
    return await fn();
  } finally {
    cropsRunning--;
    cropWaiting.shift()?.();
  }
}

/**
 * GET /photos/faces/:faceId/crop — a square close-up of one face, made once
 * and cached. Falls back to the photo's thumbnail if it can't be cropped.
 */
async function faceCrop(req, res, next) {
  try {
    const face = Face.findById(parseInt(req.params.faceId, 10));
    if (!face || face.is_deleted) throw new NotFoundError('Face');
    const dir = path.join(getStoragePath('thumbnails', 'hot'), 'faces');
    const cached = path.join(dir, `face_${face.id}.jpg`);

    if (!fs.existsSync(cached)) {
      const box = JSON.parse(face.bounding_box || '{}');
      const relative = [box.x, box.y, box.width, box.height].every((v) => typeof v === 'number' && v >= 0 && v <= 1);
      if (!relative || !fs.existsSync(face.file_path)) {
        return res.redirect(302, `${req.baseUrl.replace(/\/photos$/, '')}/files/${face.file_id}/thumbnail`);
      }
      await withCropSlot(async () => {
        if (fs.existsSync(cached)) return; // made while we waited
        const sharp = require('sharp');
        const { withReadableImage } = require('../utils/imageInput');
        // The box is relative to the upright photo, so a scaled copy is enough.
        const upright = await withReadableImage(face.file_path, (src) => sharp(src)
          .rotate()
          .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
          .toBuffer({ resolveWithObject: true }));
        const { width, height } = upright.info;
        // Square around the face with some room for hair and chin.
        const size = Math.max(1, Math.round(Math.min(Math.max(box.width * width, box.height * height) * 1.6, width, height)));
        const cx = (box.x + box.width / 2) * width;
        const cy = (box.y + box.height / 2) * height;
        const left = Math.round(Math.min(Math.max(cx - size / 2, 0), width - size));
        const top = Math.round(Math.min(Math.max(cy - size / 2, 0), height - size));
        fs.mkdirSync(dir, { recursive: true });
        await sharp(upright.data)
          .extract({ left, top, width: size, height: size })
          .resize(192, 192)
          .jpeg({ quality: 85 })
          .toFile(cached);
      });
    }
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.type('image/jpeg');
    res.sendFile(cached);
  } catch (err) {
    logger.warn('Face crop failed', { faceId: req.params.faceId, error: err.message });
    next(err);
  }
}

/** POST /photos/rescan (admin) — face-scan photos that were never scanned. */
function rescan(req, res, next) {
  try {
    if (req.user.role !== 'admin') throw new ForbiddenError('Admin access required');
    const ids = getDb().prepare(`
      SELECT id FROM files
      WHERE is_deleted = 0 AND file_type = 'photo'
        AND COALESCE(json_extract(metadata, '$.facesScanned'), 0) = 0
    `).all().map((r) => r.id);
    // Low priority: new uploads keep getting thumbnails first.
    jobQueue.enqueueMany('scan_faces', ids.map((fileId) => ({ fileId })), { priority: -1 });
    logActivity(req.user.id, 'rescan_faces', 'person', null, req, { photos: ids.length });
    res.json({ queued: ids.length });
  } catch (err) { next(err); }
}

module.exports = { listPeople, suggestions, getPerson, updatePerson, mergePeople, removeFace, faceCrop, rescan };
