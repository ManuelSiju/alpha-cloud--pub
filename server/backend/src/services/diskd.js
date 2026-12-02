'use strict';

// Client for alpha-diskd (scripts/alpha-diskd.py), the root helper that
// mounts plug-in disks. One JSON request per connection.

const net = require('net');
const { NotAvailableError } = require('../utils/errors');

const SOCKET = process.env.ALPHA_DISK_SOCKET || '/run/alpha-cloud/disk/disk.sock';
// No socket, nobody listening, or no permission: the helper isn't usable here.
const MISSING = new Set(['ENOENT', 'ECONNREFUSED', 'EACCES', 'ENOTDIR']);

function send(req, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    const sock = net.createConnection(SOCKET);
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('The disk helper did not answer in time'));
    }, timeoutMs);
    sock.on('connect', () => sock.write(`${JSON.stringify(req)}\n`));
    sock.on('data', (d) => {
      data += d;
      if (data.length > 1_000_000) sock.destroy();
    });
    sock.on('error', (err) => {
      clearTimeout(timer);
      reject(MISSING.has(err.code)
        ? new NotAvailableError('plugInDisks', 'The disk helper (alpha-diskd) is not installed or not running (make ctl).')
        : new Error(`Disk helper error: ${err.message}`));
    });
    sock.on('end', () => {
      clearTimeout(timer);
      try {
        const reply = JSON.parse(data.trim());
        if (!reply.ok) reject(Object.assign(new Error(reply.error || 'Disk helper refused'), { helper: true }));
        else resolve(reply);
      } catch {
        reject(new Error('The disk helper sent an unreadable answer'));
      }
    });
  });
}

module.exports = {
  SOCKET,
  list: () => send({ cmd: 'list' }, 20_000),
  rw: (disk) => send({ cmd: 'rw', disk }),
  ro: (disk) => send({ cmd: 'ro', disk }),
  prepare: (disk) => send({ cmd: 'prepare', disk }),
  lock: (disk, path) => send({ cmd: 'lock', disk, path }, 30_000),
  eject: (disk) => send({ cmd: 'eject', disk }),
  format: (disk, fstype) => send({ cmd: 'format', disk, fstype }, 1_900_000),
  smart: () => send({ cmd: 'smart' }, 120_000),
  caps: () => send({ cmd: 'caps' }, 10_000),
};
