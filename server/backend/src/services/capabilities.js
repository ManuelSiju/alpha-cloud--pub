'use strict';

// What this server can do beyond the core (files, photos, folders, shares).
// The core runs on any Docker host; the extras need Linux host helpers and
// tools. Probed at startup and again at most once a minute when asked, so a
// helper installed later (make ctl) shows up without a restart.
//
// Each entry is { available, reason }: reason says why not (or what provides
// it). The app hides screens and buttons for anything not available, and the
// matching routes answer 501 "Not available on this server".

const hostCtl = require('./hostCtl');
const { tieringEnabled, isSinglePath } = require('../config/storage');
const logger = require('../utils/logger');

const MAX_AGE_MS = 60_000;
let cache = null;
let probing = null;

const yes = (reason) => ({ available: true, reason });
const no = (reason) => ({ available: false, reason });

async function probeDiskd() {
  // The disks service's helper (alpha-diskd, or a stand-in in tests).
  const helper = require('./disks')._helper();
  try {
    if (typeof helper.caps !== 'function') {
      await helper.list();
      return { ok: true, caps: null };
    }
    return { ok: true, caps: await helper.caps() };
  } catch (err) {
    if (err.code === 'NOT_AVAILABLE') return { ok: false, reason: err.details.reason };
    // An older helper without "caps": it runs, but can't say which tools it has.
    if (err.helper) return { ok: true, caps: null };
    return { ok: false, reason: err.message };
  }
}

async function probeCtl() {
  try {
    const r = await hostCtl.send('qb_status', 10_000);
    return { ok: !!r.ok, firewall: r.firewall || null, reason: r.ok ? null : r.error };
  } catch (err) {
    return { ok: false, reason: err.details?.reason || err.message };
  }
}

function tool(d, key, what) {
  if (!d.ok) return no(d.reason);
  if (!d.caps) return no('The disk helper is too old to report this (make ctl).');
  return d.caps[key] ? yes(`${what} found on the host`) : no(`${what} is not installed on the host`);
}

async function probe() {
  const [d, ctl] = await Promise.all([probeDiskd(), probeCtl()]);
  const caps = d.caps || {};
  const luks = !d.ok ? no(d.reason)
    : !caps.luksEnabled ? no('BACKUP_DISK_LUKS is not true')
      : !caps.cryptsetup ? no('cryptsetup is not installed on the host')
        : !caps.luksKey ? no('Key file missing or not 0600 (see README)')
          : yes('cryptsetup and key file present');
  const format = !d.ok ? no(d.reason)
    : !d.caps ? yes('alpha-diskd is running (it does not report its tools)')
      : (caps.mkfs?.ext4 || caps.mkfs?.exfat) ? yes(`mkfs for ${['ext4', 'exfat'].filter((f) => caps.mkfs?.[f]).join(', ')}`)
        : no('Neither mkfs.ext4 nor mkfs.exfat is installed on the host');
  const firewall = !ctl.ok ? no(ctl.reason)
    : ctl.firewall && ctl.firewall !== 'none' ? yes(`${ctl.firewall} opens the torrent port only while qBittorrent is on`)
      : no('No supported firewall (firewalld or ufw) on the host; nothing to open');

  return {
    tiering: tieringEnabled() ? yes('Two storage paths on different filesystems')
      : no(isSinglePath() ? 'One storage path'
        : process.env.TIERING_ENABLED === 'false' ? 'TIERING_ENABLED=false' : 'STORAGE_HOT and STORAGE_COLD are on the same filesystem'),
    plugInDisks: d.ok ? yes('alpha-diskd is running') : no(d.reason),
    diskFormat: format,
    fileLock: tool(d, 'chattr', 'chattr'),
    smart: tool(d, 'smartctl', 'smartctl'),
    luks,
    ups: tool(d, 'nut', 'NUT (upsmon)'),
    qbittorrentSwitch: ctl.ok ? yes('alpha-ctl is running') : no(ctl.reason),
    firewallSwitch: firewall,
  };
}

/** Current capabilities (refreshed when older than a minute). */
async function get() {
  if (cache && Date.now() - cache.at < MAX_AGE_MS) return cache.value;
  if (!probing) {
    probing = probe()
      .then((value) => {
        cache = { at: Date.now(), value };
        return value;
      })
      .finally(() => { probing = null; });
  }
  return probing;
}

async function logAtStartup() {
  try {
    const caps = await get();
    const on = Object.keys(caps).filter((k) => caps[k].available);
    const off = Object.keys(caps).filter((k) => !caps[k].available);
    logger.info('Capabilities', { available: on, notAvailable: off });
  } catch (err) {
    logger.warn('Capability check failed', { error: err.message });
  }
}

module.exports = { get, logAtStartup, _reset: () => { cache = null; } };
