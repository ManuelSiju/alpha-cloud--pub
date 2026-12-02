'use strict';

// qBittorrent on/off (admin). Off by default; when on, it turns itself off
// after QB_AUTO_OFF_HOURS (6, changeable in the app), with a warning 10
// minutes before that offers "Keep on 2 more hours". Starting and stopping go
// through the host helper (alpha-ctl): container, peer port 6881 in firewalld,
// tailnet Web UI. Every change goes to the Activity Log and to all admins.

const { getDb } = require('../config/database');
const { logActivity } = require('../middleware/auth');
const { AppError } = require('../utils/errors');
const settings = require('./appSettings');
const notify = require('./notify');
const hostCtl = require('./hostCtl');
const logger = require('../utils/logger');

const WARN_BEFORE_MS = 10 * 60_000;
const KEEP_ON_MS = 2 * 3600_000;
const MAX_CHANGES_PER_HOUR = 5;
const STATE = 'qbittorrent';

const defaultHours = () => Math.min(Math.max(parseInt(process.env.QB_AUTO_OFF_HOURS, 10) || 6, 1), 48);

function state() {
  return settings.get(STATE, { on: false, onSince: null, autoOffAt: null, warned: false, autoOffHours: defaultHours() });
}
function save(next) {
  settings.set(STATE, next);
  return next;
}
const isOn = () => !!state().on;

function changesLastHour() {
  return getDb().prepare(`SELECT COUNT(*) AS n FROM activity_log WHERE action IN ('qb_on', 'qb_off')
    AND user_id IS NOT NULL AND timestamp >= datetime('now', '-1 hour')`).get().n;
}

function tellAdmins(title, body, extra = {}) {
  notify.create({ audience: 'admins', kind: 'qbittorrent', title, body, ttlMs: 24 * 3600_000, ...extra });
}

async function helper(command) {
  const reply = await hostCtl.send(command);
  if (!reply.ok) throw new AppError(reply.error || `qBittorrent ${command} failed`, 502, 'HOST_HELPER_FAILED');
  return reply;
}

async function turnOn(user, req) {
  if (changesLastHour() >= MAX_CHANGES_PER_HOUR) {
    throw new AppError('qBittorrent was switched 5 times in the last hour. Try again later.', 429, 'TOO_MANY_CHANGES');
  }
  const s = state();
  const reply = await helper('qb_start');
  const now = Date.now();
  const next = save({ ...s, on: true, onSince: now, autoOffAt: now + s.autoOffHours * 3600_000, warned: false });
  logActivity(user.id, 'qb_on', 'system', null, req, { autoOffHours: s.autoOffHours });
  tellAdmins('qBittorrent turned on', `By ${user.name}. It turns off by itself after ${s.autoOffHours} h.`);
  return { ...next, helper: reply };
}

async function turnOff(user, req, reason = 'manual') {
  if (user && changesLastHour() >= MAX_CHANGES_PER_HOUR) {
    throw new AppError('qBittorrent was switched 5 times in the last hour. Try again later.', 429, 'TOO_MANY_CHANGES');
  }
  const reply = await helper('qb_stop');
  const s = save({ ...state(), on: false, onSince: null, autoOffAt: null, warned: false });
  notify.resolve('qb-auto-off');
  if (user) {
    logActivity(user.id, 'qb_off', 'system', null, req, {});
    tellAdmins('qBittorrent turned off', `By ${user.name}.`);
  } else {
    logActivity(null, 'qb_auto_off', 'system', null, null, { reason });
    tellAdmins('qBittorrent turned off',
      reason === 'auto' ? 'It was on for the set time. Unfinished downloads continue next time it is turned on.'
        : 'It was stopped outside the app.');
  }
  return { ...s, helper: reply };
}

/** "Keep on 2 more hours" from the warning. */
function keepOn(user, req) {
  const s = state();
  if (!s.on) throw new AppError('qBittorrent is off.', 409, 'QB_OFF');
  const next = save({ ...s, autoOffAt: Math.max(Date.now(), s.autoOffAt || 0) + KEEP_ON_MS, warned: false });
  notify.resolve('qb-auto-off');
  logActivity(user.id, 'qb_keep_on', 'system', null, req, { autoOffAt: new Date(next.autoOffAt).toISOString() });
  return next;
}

function setAutoOffHours(user, hours, req) {
  const h = Number(hours);
  if (!Number.isInteger(h) || h < 1 || h > 48) throw new AppError('Choose 1 to 48 hours', 400, 'VALIDATION_ERROR');
  const s = state();
  const next = save({ ...s, autoOffHours: h, autoOffAt: s.on ? s.onSince + h * 3600_000 : null, warned: false });
  logActivity(user.id, 'qb_auto_off_hours', 'system', null, req, { hours: h });
  return next;
}

/** Live status for the Admin Panel. */
async function status() {
  const s = state();
  let host = null;
  try {
    host = await hostCtl.send('qb_status', 20_000);
  } catch (err) {
    host = { ok: false, error: err.details?.reason || err.message };
  }
  const activeDownloads = getDb().prepare("SELECT COUNT(*) AS n FROM torrents WHERE status = 'downloading'").get().n;
  return {
    on: s.on,
    running: host.ok ? host.running : null,
    onSince: s.onSince ? new Date(s.onSince).toISOString() : null,
    autoOffAt: s.autoOffAt ? new Date(s.autoOffAt).toISOString() : null,
    autoOffHours: s.autoOffHours,
    portOpen: host.ok ? host.portOpen : null,
    webUi: host.ok ? host.webUi : null,
    activeDownloads,
    helperError: host.ok ? null : host.error,
  };
}

/** Every minute: warn, auto-off, and match the real container state. */
async function tick(now = Date.now()) {
  const s = state();
  if (s.on && s.autoOffAt && now >= s.autoOffAt) {
    await turnOff(null, null, 'auto');
    return 'auto-off';
  }
  if (s.on && s.autoOffAt && !s.warned && now >= s.autoOffAt - WARN_BEFORE_MS) {
    save({ ...s, warned: true });
    notify.create({
      audience: 'admins', kind: 'qbittorrent', ref: 'qb-auto-off',
      title: 'qBittorrent turns off in 10 minutes',
      body: 'Downloads continue next time it is turned on.',
      actions: [{ label: 'Keep on 2 more hours', method: 'POST', path: '/admin/qbittorrent/keep-on', adminOnly: true }],
      ttlMs: WARN_BEFORE_MS,
    });
    return 'warned';
  }
  return 'idle';
}

/** Turned on or off outside the app (make qb-on/off, reboot): follow the container. */
async function reconcile() {
  const host = await hostCtl.send('qb_status', 20_000);
  if (!host.ok) return;
  const s = state();
  if (s.on && !host.running) {
    save({ ...s, on: false, onSince: null, autoOffAt: null, warned: false });
    logActivity(null, 'qb_auto_off', 'system', null, null, { reason: 'stopped outside the app' });
    tellAdmins('qBittorrent is off', 'It was stopped outside the app (or the server restarted).');
  } else if (!s.on && host.running) {
    const since = Date.parse(host.startedAt) || Date.now();
    save({ ...s, on: true, onSince: since, autoOffAt: Date.now() + s.autoOffHours * 3600_000, warned: false });
    logActivity(null, 'qb_on', 'system', null, null, { reason: 'started outside the app' });
    tellAdmins('qBittorrent is on', `Started outside the app. It turns off by itself after ${s.autoOffHours} h.`);
  }
}

function startQbWatch() {
  let n = 0;
  setInterval(async () => {
    try {
      await tick();
      if (n++ % 5 === 0) await reconcile();
    } catch (err) {
      if (err.code !== 'NOT_AVAILABLE') logger.warn('qBittorrent check failed', { error: err.message });
    }
  }, 60_000).unref();
}

module.exports = {
  isOn, state, turnOn, turnOff, keepOn, setAutoOffHours, status, tick, reconcile, startQbWatch,
  MAX_CHANGES_PER_HOUR,
};
