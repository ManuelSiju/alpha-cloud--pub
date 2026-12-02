'use strict';

const { getDb } = require('../config/database');

// A person is a group of faces (faces.person_id). Names, hiding and the link
// to a family member's account live in `people`; photos are never copied —
// a person's page is a view of the photos their faces are in.

// People worth showing by default: named, linked to someone, or seen in at
// least this many photos. One-off faces (strangers) wait behind "Show more".
const MIN_PHOTOS_TO_SHOW = 2;
// "Who is this?" only asks about unnamed people seen this often.
const MIN_PHOTOS_TO_ASK = 3;

const LIST_SQL = `
  SELECT
    f.person_id AS personId,
    p.name AS name,
    COALESCE(p.hidden, 0) AS hidden,
    p.user_id AS userId,
    COUNT(DISTINCT f.file_id) AS photoCount,
    (SELECT f2.id FROM faces f2 JOIN files fi2 ON fi2.id = f2.file_id
      WHERE f2.person_id = f.person_id AND fi2.is_deleted = 0
      ORDER BY f2.confidence DESC LIMIT 1) AS coverFaceId,
    MAX(fi.uploaded_at) AS lastSeen
  FROM faces f
  JOIN files fi ON fi.id = f.file_id AND fi.is_deleted = 0
  LEFT JOIN people p ON p.person_id = f.person_id
  WHERE f.person_id IS NOT NULL
  GROUP BY f.person_id
`;

function format(row, meId) {
  return row && {
    personId: row.personId,
    name: row.name || null,
    hidden: !!row.hidden,
    isMe: !!meId && row.userId === meId,
    linked: !!row.userId,
    photoCount: row.photoCount,
    coverFaceId: row.coverFaceId,
  };
}

class Person {
  /** view: 'main' (named, frequent, or you), 'more' (the rest), 'hidden'. */
  static list(view, meId) {
    const rows = getDb().prepare(`${LIST_SQL}
      ORDER BY (p.user_id = ?) DESC, (p.name IS NULL), photoCount DESC, lastSeen DESC`).all(meId || 0);
    const main = (r) => !r.hidden && (r.name || r.userId || r.photoCount >= MIN_PHOTOS_TO_SHOW);
    const pick = {
      main,
      more: (r) => !r.hidden && !main(r),
      hidden: (r) => !!r.hidden,
    }[view] || main;
    return rows.filter(pick).map((r) => format(r, meId));
  }

  static counts() {
    const rows = getDb().prepare(LIST_SQL).all();
    const main = (r) => !r.hidden && (r.name || r.userId || r.photoCount >= MIN_PHOTOS_TO_SHOW);
    return {
      main: rows.filter(main).length,
      more: rows.filter((r) => !r.hidden && !main(r)).length,
      hidden: rows.filter((r) => r.hidden).length,
    };
  }

  /** Unnamed, visible people seen often: candidates for "Who is this?". */
  static suggestions(meId, limit = 3) {
    return getDb().prepare(`${LIST_SQL}
      HAVING p.name IS NULL AND COALESCE(p.hidden, 0) = 0 AND p.user_id IS NULL AND photoCount >= ?
      ORDER BY photoCount DESC, lastSeen DESC LIMIT ?`).all(MIN_PHOTOS_TO_ASK, limit).map((r) => format(r, meId));
  }

  static find(personId, meId) {
    const row = getDb().prepare(`${LIST_SQL} HAVING f.person_id = ?`).get(personId);
    return format(row, meId);
  }

  /** Makes sure a people row exists for a face group. */
  static ensure(personId) {
    getDb().prepare('INSERT OR IGNORE INTO people (person_id) VALUES (?)').run(personId);
  }

  static update(personId, { name, hidden, userId }) {
    Person.ensure(personId);
    const sets = [];
    const params = [];
    if (name !== undefined) { sets.push('name = ?'); params.push(name); }
    if (hidden !== undefined) { sets.push('hidden = ?'); params.push(hidden ? 1 : 0); }
    if (userId !== undefined) { sets.push('user_id = ?'); params.push(userId); }
    if (!sets.length) return;
    getDb().prepare(`UPDATE people SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE person_id = ?`)
      .run(...params, personId);
  }

  static linkedTo(userId) {
    return getDb().prepare('SELECT person_id AS personId FROM people WHERE user_id = ?').get(userId);
  }

  /**
   * Moves every face of `fromId` into `intoId`. The kept name: the target's,
   * or the source's if the target had none. Same for the account link.
   */
  static merge(fromId, intoId) {
    const db = getDb();
    db.transaction(() => {
      Person.ensure(fromId);
      Person.ensure(intoId);
      const from = db.prepare('SELECT * FROM people WHERE person_id = ?').get(fromId);
      const into = db.prepare('SELECT * FROM people WHERE person_id = ?').get(intoId);
      db.prepare('UPDATE faces SET person_id = ? WHERE person_id = ?').run(intoId, fromId);
      db.prepare('DELETE FROM people WHERE person_id = ?').run(fromId);
      db.prepare(`UPDATE people SET name = ?, user_id = ?, hidden = 0, updated_at = CURRENT_TIMESTAMP
        WHERE person_id = ?`).run(into.name || from.name, into.user_id || from.user_id, intoId);
    })();
  }
}

Person.MIN_PHOTOS_TO_SHOW = MIN_PHOTOS_TO_SHOW;
Person.MIN_PHOTOS_TO_ASK = MIN_PHOTOS_TO_ASK;
module.exports = Person;
