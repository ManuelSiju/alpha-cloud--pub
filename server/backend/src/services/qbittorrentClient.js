'use strict';

const axios = require('axios');
const logger = require('../utils/logger');

const QB_HOST = process.env.QB_HOST || 'localhost';
const QB_PORT = process.env.QB_PORT || '8090';
const QB_USERNAME = process.env.QB_USERNAME || 'admin';
const QB_PASSWORD = process.env.QB_PASSWORD || 'adminadmin';
const BASE_URL = `http://${QB_HOST}:${QB_PORT}`;
// A stuck qBittorrent must not hang the Admin Panel's requests.
const TIMEOUT_MS = 15_000;

let sessionCookie = null;

async function authenticate() {
  try {
    const res = await axios.post(`${BASE_URL}/api/v2/auth/login`,
      `username=${encodeURIComponent(QB_USERNAME)}&password=${encodeURIComponent(QB_PASSWORD)}`,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: TIMEOUT_MS }
    );
    const cookies = res.headers['set-cookie'];
    if (cookies) {
      sessionCookie = cookies[0].split(';')[0];
    }
    return sessionCookie;
  } catch (err) {
    logger.warn('qBittorrent auth failed', { error: err.message });
    throw err;
  }
}

function getHeaders() {
  return sessionCookie ? { Cookie: sessionCookie } : {};
}

async function request(method, path, data = null, retried = false) {
  try {
    const config = { method, url: `${BASE_URL}/api/v2${path}`, headers: getHeaders(), timeout: TIMEOUT_MS };
    if (data) {
      if (typeof data === 'string') {
        config.data = data;
        config.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      } else {
        config.data = data;
      }
    }
    const res = await axios(config);
    return res.data;
  } catch (err) {
    if (err.response?.status === 403 && !retried) {
      await authenticate();
      return request(method, path, data, true);
    }
    throw err;
  }
}

async function list() {
  await authenticate().catch(() => {});
  return request('get', '/torrents/info') || [];
}

async function addMagnet(magnet) {
  await authenticate().catch(() => {});
  return request('post', '/torrents/add', `urls=${encodeURIComponent(magnet)}&savepath=/downloads`);
}

async function addTorrentFile(torrentBuffer) {
  await authenticate().catch(() => {});
  const FormData = require('form-data');
  const form = new FormData();
  form.append('torrents', torrentBuffer, { filename: 'upload.torrent', contentType: 'application/x-bittorrent' });
  form.append('savepath', '/downloads');
  const res = await axios.post(`${BASE_URL}/api/v2/torrents/add`, form, {
    headers: { ...getHeaders(), ...form.getHeaders() },
  });
  return res.data;
}

function validateHash(hash) {
  if (!/^[a-fA-F0-9]{40}$/.test(hash)) throw new Error(`Invalid torrent hash format: ${hash}`);
  return hash.toLowerCase();
}

async function getDetails(hash) {
  await authenticate().catch(() => {});
  const h = validateHash(hash);
  const list = await request('get', `/torrents/info?hashes=${h}`);
  return list?.[0] || null;
}

async function pause(hash) {
  await authenticate().catch(() => {});
  const h = validateHash(hash);
  return request('post', '/torrents/pause', `hashes=${h}`);
}

async function resume(hash) {
  await authenticate().catch(() => {});
  const h = validateHash(hash);
  return request('post', '/torrents/resume', `hashes=${h}`);
}

async function remove(hash, deleteFiles = false) {
  await authenticate().catch(() => {});
  const h = validateHash(hash);
  return request('post', '/torrents/delete', `hashes=${h}&deleteFiles=${deleteFiles}`);
}

module.exports = { list, addMagnet, addTorrentFile, getDetails, pause, resume, remove };
