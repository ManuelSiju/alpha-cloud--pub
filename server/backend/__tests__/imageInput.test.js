'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-cloud-img-'));
process.env.STORAGE_HOT = path.join(tmp, 'hot');
process.env.STORAGE_COLD = path.join(tmp, 'cold');
process.env.LOG_DIR = path.join(tmp, 'logs');
process.env.LOG_LEVEL = 'error';

// Stand-in for heif-convert: copies a real JPEG to the output path ($4), or
// to "<out>-1.jpg" like heif-convert does for files with several pictures.
const fakeJpeg = path.join(tmp, 'fake.jpg');
const fake = path.join(tmp, 'heif-convert');
fs.writeFileSync(fake, `#!/bin/sh\nif [ -n "$FAKE_MULTI" ]; then cp "${fakeJpeg}" "\${4%.jpg}-1.jpg"; else cp "${fakeJpeg}" "$4"; fi\n`);
fs.chmodSync(fake, 0o755);
process.env.HEIF_CONVERT_PATH = fake;

const sharp = require('sharp');
const { withReadableImage, needsConversion } = require('../src/utils/imageInput');
const { initializeStorage } = require('../src/config/storage');
const { generateThumbnail } = require('../src/services/thumbnailGenerator');

// First bytes of a real iPhone photo: an ISO "ftyp" box with brand "heic".
function heicFile(name) {
  const p = path.join(tmp, name);
  const box = Buffer.alloc(24);
  box.writeUInt32BE(24, 0);
  box.write('ftypheic', 4, 'latin1');
  box.write('mif1heic', 16, 'latin1');
  fs.writeFileSync(p, box);
  return p;
}

beforeAll(async () => {
  await initializeStorage();
  await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#40a060' } }).jpeg().toFile(fakeJpeg);
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('decides by content: HEIC and BMP are converted, others go to sharp directly', () => {
  expect(needsConversion(heicFile('a.jpg'))).toBe('heif'); // the name doesn't matter
  const bmp = path.join(tmp, 'b.bin');
  fs.writeFileSync(bmp, Buffer.from('BM0000000000'));
  expect(needsConversion(bmp)).toBe('bmp');
  expect(needsConversion(fakeJpeg)).toBeNull();
});

test('HEIC photos get a thumbnail, and the temporary JPEG is removed', async () => {
  const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('alpha-img-')).length;
  const thumb = await generateThumbnail(heicFile('IMG_0001.HEIC'), 'photo');
  const meta = await sharp(thumb).metadata();
  expect(Math.max(meta.width, meta.height)).toBe(400);
  expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('alpha-img-')).length).toBe(before);
});

test('a HEIC with several pictures uses the first one', async () => {
  process.env.FAKE_MULTI = '1';
  try {
    const width = await withReadableImage(heicFile('burst.heic'), async (src) => (await sharp(src).metadata()).width);
    expect(width).toBe(1200);
  } finally {
    delete process.env.FAKE_MULTI;
  }
});

test('a missing converter gives a clear error', async () => {
  jest.resetModules();
  process.env.HEIF_CONVERT_PATH = path.join(tmp, 'nope');
  const { withReadableImage: again } = require('../src/utils/imageInput');
  await expect(again(heicFile('c.heic'), () => null)).rejects.toThrow(/heif-convert is not installed/);
  process.env.HEIF_CONVERT_PATH = fake;
});
