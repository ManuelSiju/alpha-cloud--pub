'use strict';

const { getDb } = require('../config/database');
const { parseJsonSafe } = require('../utils/helpers');

class Face {
  static create(data) {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO faces (file_id, person_id, person_name, bounding_box, embedding, confidence)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      data.fileId, data.personId || null, data.personName || null,
      JSON.stringify(data.boundingBox), JSON.stringify(data.embedding), data.confidence
    );
    return result.lastInsertRowid;
  }

  /** One row per photo (the clearest face if the person appears twice), live photos only. */
  static findByPersonId(personId) {
    return getDb().prepare(`
      SELECT f.*, MAX(f.confidence) AS confidence, fi.filename, fi.original_name, fi.thumbnail_path,
             fi.file_type, fi.uploaded_at
      FROM faces f
      JOIN files fi ON fi.id = f.file_id
      WHERE f.person_id = ? AND fi.is_deleted = 0
      GROUP BY f.file_id
      ORDER BY fi.uploaded_at DESC
    `).all(personId);
  }

  static findById(id) {
    return getDb().prepare(`
      SELECT f.*, fi.file_path, fi.is_deleted FROM faces f JOIN files fi ON fi.id = f.file_id WHERE f.id = ?
    `).get(id);
  }

  /** "Not this person": the face leaves its group and is no longer used for matching. */
  static detach(id) {
    return getDb().prepare('UPDATE faces SET person_id = NULL WHERE id = ?').run(id);
  }

  static getNextPersonId() {
    // Above every id ever used, including people merged away or left without faces.
    const row = getDb().prepare(`SELECT MAX(
      (SELECT COALESCE(MAX(person_id), 0) FROM faces),
      (SELECT COALESCE(MAX(person_id), 0) FROM people)) + 1 AS next_id`).get();
    return row.next_id;
  }

  static getAllEmbeddings() {
    return getDb().prepare('SELECT id, person_id, embedding FROM faces WHERE person_id IS NOT NULL').all()
      .map(f => ({ ...f, embedding: parseJsonSafe(f.embedding, []) }));
  }

}

module.exports = Face;
