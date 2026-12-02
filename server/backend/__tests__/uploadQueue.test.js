'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-queue-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';
process.env.PIN_SALT = 'test-salt';
process.env.FACE_RECOGNITION = 'false';

const express = require('express');
const request = require('supertest');
const sharp = require('sharp');
const { initializeDatabase, closeDatabase, getDb } = require('../src/config/database');
const { initializeStorage } = require('../src/config/storage');
const { errorHandler } = require('../src/utils/errors');
const queue = require('../src/services/jobQueue');
const { runOnce } = require('../src/worker');
const { processFile } = require('../src/services/fileProcessing');

let app;
let png;
const as = { 'Tailscale-User-Login': 'up@example.com', 'Tailscale-User-Name': 'Uploader' };
const jobs = () => getDb().prepare('SELECT * FROM jobs ORDER BY id').all();

beforeAll(async () => {
  await initializeDatabase();
  await initializeStorage();
  app = express();
  app.use('/api/v1/files', require('../src/routes/files'));
  app.use('/api/v1/uploads', require('../src/routes/uploads'));
  app.use(errorHandler);
  png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#00d9ff' } }).png().toBuffer();
});

afterAll(() => {
  closeDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => getDb().prepare('DELETE FROM jobs').run());

// Uploads a whole file through the resumable endpoint; returns the file id.
async function tusUpload(buf, filename, filetype, uploadKey) {
  const meta = [['filename', filename], ['filetype', filetype], ...(uploadKey ? [['uploadKey', uploadKey]] : [])]
    .map(([k, v]) => `${k} ${Buffer.from(v).toString('base64')}`).join(',');
  const created = await request(app).post('/api/v1/uploads').set(as).set('Tus-Resumable', '1.0.0')
    .set('Upload-Length', String(buf.length)).set('Upload-Metadata', meta).expect(201);
  const head = await request(app).head(created.headers.location).set(as).expect(200);
  if (head.headers['x-file-id']) return Number(head.headers['x-file-id']);
  const done = await request(app).patch(created.headers.location).set(as).set('Tus-Resumable', '1.0.0')
    .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', head.headers['upload-offset'])
    .send(buf).expect(204);
  return Number(done.headers['x-file-id']);
}

describe('upload', () => {
  test('a finished upload is recorded at once; processing waits in the background queue', async () => {
    const id = await tusUpload(png, 'a.png', 'image/png');
    const file = (await request(app).get(`/api/v1/files/${id}`).set(as).expect(200)).body.file;
    expect(file.processed).toBe(false);
    expect(file.thumbnailPath).toBeFalsy();
    expect(jobs()).toEqual([expect.objectContaining({ type: 'process_file', status: 'queued' })]);
    expect(JSON.parse(jobs()[0].payload)).toEqual({ fileId: id });
  });

  test('documents need no processing job', async () => {
    await tusUpload(Buffer.from('hello'), 'n.txt', 'text/plain');
    expect(jobs()).toHaveLength(0);
  });

  test('the same upload key never stores a second copy', async () => {
    const key = 'retry-key-123456';
    const first = await tusUpload(png, 'same.png', 'image/png', key);
    const again = await tusUpload(png, 'same.png', 'image/png', key);
    expect(again).toBe(first);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM files WHERE upload_key = ?').get(key).n).toBe(1);
    expect(jobs()).toHaveLength(1);
  });

  test('refuses an upload that cannot fit on the SSD before receiving it', async () => {
    const spy = jest.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: 10, bsize: 4096 });
    try {
      await request(app).post('/api/v1/uploads').set(as).set('Tus-Resumable', '1.0.0')
        .set('Upload-Length', '100000').set('Upload-Metadata', `filename ${Buffer.from('x.jpg').toString('base64')}`)
        .expect(507);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('job queue', () => {
  test('claims due jobs in order, skips future ones, completes', () => {
    const a = queue.enqueue('t', { n: 1 });
    queue.enqueue('t', { n: 2 }, { delaySeconds: 3600 });
    const job = queue.claimNext();
    expect(job.id).toBe(a);
    expect(job.payload).toEqual({ n: 1 });
    expect(job.attempts).toBe(1);
    expect(queue.claimNext()).toBeNull();
    queue.complete(job.id);
    expect(queue.counts()).toEqual({ done: 1, queued: 1 });
  });

  test('failed jobs back off and are retried, then give up after max attempts', () => {
    queue.enqueue('t', {}, { maxAttempts: 2 });
    let job = queue.claimNext();
    expect(queue.fail(job, new Error('boom'))).toBe('queued');
    expect(queue.claimNext()).toBeNull(); // waiting for the backoff
    getDb().prepare("UPDATE jobs SET run_after = datetime('now', '-1 second')").run();
    job = queue.claimNext();
    expect(job.attempts).toBe(2);
    expect(queue.fail(job, new Error('boom again'))).toBe('failed');
    expect(jobs()[0]).toMatchObject({ status: 'failed', last_error: 'boom again' });
    expect(queue.backoffSeconds(1)).toBe(30);
    expect(queue.backoffSeconds(3)).toBe(120);
    expect(queue.backoffSeconds(50)).toBe(3600);
  });

  test('jobs interrupted by a crash go back in the queue', () => {
    queue.enqueue('t');
    queue.claimNext();
    expect(queue.recoverInterrupted()).toBe(1);
    expect(queue.claimNext()).not.toBeNull();
  });

  test('worker runs handlers and requeues on error', async () => {
    queue.enqueue('ok');
    queue.enqueue('bad');
    const seen = [];
    const handlers = {
      ok: async () => seen.push('ok'),
      bad: async () => { throw new Error('nope'); },
    };
    expect(await runOnce(handlers)).toBe(true);
    expect(await runOnce(handlers)).toBe(true);
    expect(await runOnce(handlers)).toBe(false);
    expect(seen).toEqual(['ok']);
    expect(jobs().map((j) => j.status)).toEqual(['done', 'queued']);
  });
});

test('process_file makes the thumbnail and marks the file processed', async () => {
  const id = await tusUpload(png, 'thumb.png', 'image/png');
  await processFile({ fileId: id });
  const row = getDb().prepare('SELECT thumbnail_path, metadata FROM files WHERE id = ?').get(id);
  expect(fs.existsSync(row.thumbnail_path)).toBe(true);
  expect(JSON.parse(row.metadata).processed).toBe(true);
  // Running it again (a retry) is harmless.
  await processFile({ fileId: id });
});

describe('stuck and crashing jobs', () => {
  test('a job that runs too long is failed for retry and reported as stuck', async () => {
    queue.enqueue('hang');
    const stuck = jest.fn();
    await runOnce({ hang: () => new Promise(() => {}) }, stuck, 50);
    expect(stuck).toHaveBeenCalledTimes(1);
    expect(jobs()[0]).toMatchObject({ status: 'queued', last_error: 'Job took longer than 0s' });
  });

  test('a job that keeps crashing the worker stops after its attempts', () => {
    queue.enqueue('crashy', {}, { maxAttempts: 2 });
    queue.claimNext(); // attempt 1, then the worker dies
    expect(queue.recoverInterrupted()).toBe(1);
    getDb().prepare("UPDATE jobs SET run_after = datetime('now', '-1 second')").run();
    queue.claimNext(); // attempt 2, dies again
    expect(queue.recoverInterrupted()).toBe(0);
    expect(jobs()[0]).toMatchObject({ status: 'failed', last_error: 'Interrupted too many times' });
  });
});
