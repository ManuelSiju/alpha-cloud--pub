'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-faces-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';

const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const Face = require('../src/models/Face');
const Person = require('../src/models/Person');
const { assignPeople } = require('../src/services/faceRecognition');

// Tiny 3-number "descriptors" stand in for the real 128-number ones.
const MOM = [0, 0, 0];
const SISTER = [0.3, 0, 0]; // looks a bit like Mom (distance 0.3)

describe('assigning people within one photo', () => {
  const known = [
    { person_id: 1, embedding: MOM },
    { person_id: 2, embedding: SISTER },
  ];

  test('each face gets its closest person', () => {
    expect(assignPeople([[0.01, 0, 0], [0.29, 0, 0]], known, 3)).toEqual([1, 2]);
  });

  test('a person is used at most once per photo; the closer face wins', () => {
    // Both faces are close to Mom, Sister is not known yet.
    expect(assignPeople([[0.2, 0, 0], [0.05, 0, 0]], [{ person_id: 1, embedding: MOM }], 3)).toEqual([3, 1]);
  });

  test('the second face falls back to its next best person, not a duplicate', () => {
    // Face A is closest to Mom; face B is close to Mom too but also matches Sister.
    expect(assignPeople([[0.02, 0, 0], [0.12, 0, 0]], known, 3)).toEqual([1, 2]);
  });

  test('strangers each become a separate new person', () => {
    expect(assignPeople([[5, 5, 5], [9, 9, 9]], known, 7)).toEqual([7, 8]);
  });

  test('ignores broken or unnamed embeddings', () => {
    const odd = [{ person_id: null, embedding: MOM }, { person_id: 4, embedding: [0, 0] }];
    expect(assignPeople([[0, 0, 0]], odd, 9)).toEqual([9]);
  });
});

describe('people queries', () => {
  let live;
  let other;
  let gone;

  beforeAll(async () => {
    await initializeDatabase();
    const db = getDb();
    db.prepare("INSERT INTO users (tailscale_email, name) VALUES ('a@example.com', 'A')").run();
    const add = (name, deleted = 0) => db.prepare(
      `INSERT INTO files (filename, original_name, file_path, file_type, uploaded_by, is_deleted)
       VALUES (?, ?, ?, 'photo', 1, ?)`,
    ).run(name, name, path.join(tmp, name), deleted).lastInsertRowid;
    live = add('family.jpg');
    other = add('beach.jpg');
    gone = add('deleted.jpg', 1);
    const face = (fileId, personId, confidence) =>
      Face.create({ fileId, personId, boundingBox: {}, embedding: MOM, confidence });
    // Person 1 appears twice in the same photo (e.g. in a mirror) and once more elsewhere.
    face(live, 1, 0.9);
    face(live, 1, 0.6);
    face(other, 1, 0.99);
    // Person 2 is only in a deleted photo.
    face(gone, 2, 0.9);
  });

  afterAll(async () => {
    closeDatabase();
    // Let the logger finish opening/closing its file before the folder goes.
    const logger = require('../src/utils/logger');
    await new Promise((resolve) => {
      logger.on('finish', resolve);
      logger.end();
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('a person shows each photo once, counting photos rather than faces', () => {
    const people = Person.list('main');
    expect(people).toEqual([expect.objectContaining({ personId: 1, photoCount: 2 })]);
    // Cover = the clearest face, on a photo that still exists.
    const cover = Face.findById(people[0].coverFaceId);
    expect(cover.file_id).toBe(other);
    const photos = Face.findByPersonId(1);
    expect(photos.map((p) => p.file_id).sort()).toEqual([live, other].sort());
  });

  test('people whose only photos were deleted disappear', () => {
    const all = [...Person.list('main'), ...Person.list('more'), ...Person.list('hidden')];
    expect(all.some((p) => p.personId === 2)).toBe(false);
    expect(Face.findByPersonId(2)).toEqual([]);
  });
});
