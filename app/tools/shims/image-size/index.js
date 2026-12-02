'use strict';
// Keeps image-size 1.x's sync API (path or buffer) on top of patched image-size 2.x.
const fs = require('fs');
const { imageSize } = require('image-size-patched');

function sizeOf(input) {
  const buffer = typeof input === 'string' ? fs.readFileSync(input) : input;
  return imageSize(buffer);
}

module.exports = sizeOf;
module.exports.default = sizeOf;
module.exports.imageSize = sizeOf;
