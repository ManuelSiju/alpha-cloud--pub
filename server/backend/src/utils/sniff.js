'use strict';

// File type from the first bytes ("magic bytes"), not from the name, for
// files imported from plug-in disks. Executables and scripts are refused.

const MAGIC = [
  { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/gif', test: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  { mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'audio/wav', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE' },
  { mime: 'video/x-msvideo', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'AVI ' },
  { mime: 'application/pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'audio/mpeg', test: (b) => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  { mime: 'audio/flac', test: (b) => b.subarray(0, 4).toString('latin1') === 'fLaC' },
  { mime: 'video/webm', test: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
  { mime: 'application/zip', test: (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) },
  { mime: 'application/x-rar-compressed', test: (b) => b.subarray(0, 4).toString('latin1') === 'Rar!' },
  { mime: 'application/msword', test: (b) => b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) },
];

// ISO media ("ftyp" box): mp4, mov, heic.
function isoMedia(b) {
  if (b.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
  const brand = b.subarray(8, 12).toString('latin1');
  if (/^(heic|heix|hevc|mif1|msf1)/.test(brand)) return 'image/heic';
  if (/^qt/.test(brand)) return 'video/quicktime';
  return 'video/mp4';
}

const EXECUTABLE = [
  (b) => b.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])), // ELF
  (b) => b[0] === 0x4d && b[1] === 0x5a, // MZ (Windows)
  (b) => [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(b.readUInt32BE(0)), // Mach-O
  (b) => b[0] === 0x23 && b[1] === 0x21, // #! script
];
const BLOCKED_EXT = /\.(exe|com|bat|cmd|msi|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|sh|bash|zsh|csh|ksh|py|pl|rb|php|jar|apk|app|dll|so|dylib|deb|rpm|run|bin|elf|lnk|desktop|reg)$/i;

const TEXT_EXT = { '.txt': 'text/plain', '.csv': 'text/csv' };
const OFFICE_EXT = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
};

/**
 * { mime } for an allowed file, or { blocked: reason }.
 * head: the first bytes (at least 16, ideally 4 KB); name: for zip-based
 * Office files and plain text, which have no distinctive magic.
 */
function sniff(head, name) {
  const b = Buffer.alloc(Math.max(head.length, 16));
  head.copy(b);
  const lower = String(name || '').toLowerCase();
  const ext = (lower.match(/\.[^.]+$/) || [''])[0];
  if (BLOCKED_EXT.test(lower)) return { blocked: 'Programs and scripts are not imported' };
  if (EXECUTABLE.some((t) => t(b))) return { blocked: 'Programs and scripts are not imported' };
  const iso = isoMedia(b);
  if (iso) return { mime: iso };
  const hit = MAGIC.find((m) => m.test(b));
  if (hit) {
    if (hit.mime === 'application/zip' && OFFICE_EXT[ext]) return { mime: OFFICE_EXT[ext] };
    if (hit.mime === 'application/msword' && OFFICE_EXT[ext]) return { mime: OFFICE_EXT[ext] };
    return { mime: hit.mime };
  }
  if (TEXT_EXT[ext] && !head.includes(0)) return { mime: TEXT_EXT[ext] };
  return { mime: 'application/octet-stream' };
}

/** A name safe to store: no path separators, NUL or control characters. */
function cleanName(name) {
  const n = String(name || '')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 200);
  return n || 'file';
}

module.exports = { sniff, cleanName };
