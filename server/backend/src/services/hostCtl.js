'use strict';

// Client for alpha-ctl, the host helper (scripts/alpha-ctl.py). It accepts
// exactly qb_start, qb_stop and qb_status over a Unix socket mounted into
// this container; the backend never has the Docker socket.

const net = require('net');
const { NotAvailableError } = require('../utils/errors');

const SOCKET = process.env.ALPHA_CTL_SOCKET || '/run/alpha-cloud/ctl/ctl.sock';
const COMMANDS = new Set(['qb_start', 'qb_stop', 'qb_status']);
// No socket, nobody listening, or no permission: the helper isn't usable here.
const MISSING = new Set(['ENOENT', 'ECONNREFUSED', 'EACCES', 'ENOTDIR']);

function send(command, timeoutMs = 240_000) {
  if (!COMMANDS.has(command)) return Promise.reject(new Error(`Unknown host command ${command}`));
  return new Promise((resolve, reject) => {
    let data = '';
    const sock = net.createConnection(SOCKET);
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('The host helper did not answer in time'));
    }, timeoutMs);
    sock.on('connect', () => sock.write(`${command}\n`));
    sock.on('data', (d) => {
      data += d;
      if (data.length > 65536) sock.destroy();
    });
    sock.on('error', (err) => {
      clearTimeout(timer);
      reject(MISSING.has(err.code)
        ? new NotAvailableError('qbittorrentSwitch', 'The host helper (alpha-ctl) is not installed or not running (make ctl).')
        : new Error(`Host helper error: ${err.message}`));
    });
    sock.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data.trim()));
      } catch {
        reject(new Error('The host helper sent an unreadable answer'));
      }
    });
  });
}

module.exports = { send, SOCKET };
