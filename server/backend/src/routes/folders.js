'use strict';

// Folders. Each member makes folders in My Stash; the whole family sees them
// (read-only) in the Family Stash. Only the owner adds to a folder; the owner
// or an admin can rename or delete it.
//
//   GET    /folders?scope=mine|family&ownerId=&parentId=   one level of folders
//   GET    /folders?scope=tree                              all your folders, any level
//   POST   /folders { name, parentId? }                     create
//   GET    /folders/:id                                     folder, breadcrumb, subfolders
//   GET    /folders/:id/files?type=&page=&limit=            files directly inside
//   PATCH  /folders/:id { name }                            rename
//   DELETE /folders/:id                                     delete; files go to the Recycle Bin

const express = require('express');
const { tailscaleAuth, logActivity } = require('../middleware/auth');
const Folder = require('../models/Folder');
const File = require('../models/File');
const { AppError, ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');
const { paginate } = require('../utils/helpers');
const trash = require('../services/trash');

const router = express.Router();
router.use(tailscaleAuth);

const FILE_TYPES = ['photo', 'video', 'document', 'audio'];

function idParam(value, what = 'id') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ValidationError(`Invalid ${what}`);
  return id;
}

function load(id) {
  const folder = Folder.findById(id);
  if (!folder) throw new NotFoundError('Folder');
  return folder;
}

const canManage = (req, folder) => req.user.role === 'admin' || folder.owner_id === req.user.id;

/** Unique-name clash -> 409 with a message the app can show as is. */
function saveName(fn) {
  try {
    return fn();
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new AppError('A folder with this name is already here', 409, 'FOLDER_EXISTS');
    }
    throw err;
  }
}

router.get('/', (req, res, next) => {
  try {
    if (req.query.scope === 'tree') {
      const folders = Folder.listByOwner(req.user.id).map((f) => Folder.format(f, { covers: false }));
      return res.json({ folders, total: folders.length });
    }
    const parentId = req.query.parentId ? idParam(req.query.parentId, 'parentId') : null;
    if (parentId) load(parentId);
    // Inside a folder everyone sees the same subfolders; at the top, My Stash
    // shows your own folders and the Family Stash everyone's (or one member's).
    let ownerId = null;
    if (!parentId) {
      ownerId = req.query.scope === 'family'
        ? (req.query.ownerId ? idParam(req.query.ownerId, 'ownerId') : null)
        : req.user.id;
    }
    const folders = Folder.list({ parentId, ownerId }).map((f) => Folder.format(f));
    res.json({ folders, total: folders.length });
  } catch (err) { next(err); }
});

router.post('/', (req, res, next) => {
  try {
    const name = Folder.cleanName(req.body?.name);
    const parentId = req.body?.parentId ? idParam(req.body.parentId, 'parentId') : null;
    if (parentId) {
      const parent = load(parentId);
      if (parent.owner_id !== req.user.id) throw new ForbiddenError('You can only add folders inside your own folders');
      if (Folder.path(parentId).length >= Folder.MAX_DEPTH) {
        throw new ValidationError(`Folders can go ${Folder.MAX_DEPTH} levels deep`);
      }
    }
    const folder = saveName(() => Folder.create({ name, ownerId: req.user.id, parentId }));
    logActivity(req.user.id, 'folder_create', 'folder', folder.id, req, { folderName: name });
    res.status(201).json({ folder: Folder.format(folder) });
  } catch (err) { next(err); }
});

router.get('/:id', (req, res, next) => {
  try {
    const folder = load(idParam(req.params.id));
    res.json({
      folder: Folder.format(folder),
      path: Folder.path(folder.id),
      folders: Folder.list({ parentId: folder.id }).map((f) => Folder.format(f)),
      canEdit: folder.owner_id === req.user.id,
      canManage: canManage(req, folder),
    });
  } catch (err) { next(err); }
});

router.get('/:id/files', (req, res, next) => {
  try {
    const folder = load(idParam(req.params.id));
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const types = String(req.query.type || '').split(',').map((t) => t.trim()).filter(Boolean);
    if (types.some((t) => !FILE_TYPES.includes(t))) throw new ValidationError('Invalid type');
    const fileType = types.length ? types : null;
    const { offset } = paginate(page, limit);
    const files = File.findAll({ folderId: folder.id, fileType, limit, offset }).map(File.format);
    const total = File.countAll({ folderId: folder.id, fileType });
    res.json({ files, total, page, limit });
  } catch (err) { next(err); }
});

router.patch('/:id', (req, res, next) => {
  try {
    const folder = load(idParam(req.params.id));
    if (!canManage(req, folder)) throw new ForbiddenError('Only the owner or an admin can rename this folder');
    const name = Folder.cleanName(req.body?.name);
    const updated = name === folder.name ? folder : saveName(() => Folder.rename(folder.id, name));
    if (name !== folder.name) {
      logActivity(req.user.id, 'folder_rename', 'folder', folder.id, req, { folderName: name, from: folder.name });
    }
    res.json({ folder: Folder.format(updated) });
  } catch (err) { next(err); }
});

router.delete('/:id', (req, res, next) => {
  try {
    const folder = load(idParam(req.params.id));
    if (!canManage(req, folder)) throw new ForbiddenError('Only the owner or an admin can delete this folder');
    const removed = Folder.remove(folder.id, req.user.id);
    logActivity(req.user.id, 'folder_delete', 'folder', folder.id, req, {
      folderName: folder.name,
      files: removed.files,
      folders: removed.folders,
    });
    res.json({ success: true, ...removed, keepDays: trash.KEEP_DAYS });
  } catch (err) { next(err); }
});

module.exports = router;
