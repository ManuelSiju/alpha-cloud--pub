'use strict';
// Drop-in for decode-uri-component: decode what is valid, keep invalid
// sequences as-is. Runs in linear time (no backtracking regexes).

function decodeRun(run) {
  try {
    return decodeURIComponent(run);
  } catch (e) {
    // Decode each %XX byte group on its own, keeping ones that fail.
    let out = '';
    let i = 0;
    while (i < run.length) {
      let decoded = null;
      // Try the longest UTF-8 sequence first (up to 4 bytes = 12 chars).
      for (let len = Math.min(12, run.length - i); len >= 3; len -= 3) {
        try {
          decoded = decodeURIComponent(run.slice(i, i + len));
          i += len;
          break;
        } catch (err) {
          decoded = null;
        }
      }
      if (decoded === null) {
        out += run.slice(i, i + 3);
        i += 3;
      } else {
        out += decoded;
      }
    }
    return out;
  }
}

module.exports = function decodeUriComponent(encodedURI) {
  if (typeof encodedURI !== 'string') {
    throw new TypeError('Expected `encodedURI` to be of type `string`, got `' + typeof encodedURI + '`');
  }
  const input = encodedURI.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(input);
  } catch (e) {
    return input.replace(/(?:%[0-9a-fA-F]{2})+/g, decodeRun);
  }
};
