'use strict';

// Live server figures for the Admin Panel: drives, memory and CPU, all read
// from the machine (the container sees the host's memory and CPUs).

const os = require('os');
const fs = require('fs');
const { getDiskUsage } = require('../config/storage');

/** Memory the system can still use (MemAvailable counts reclaimable cache). */
function memory() {
  const totalBytes = os.totalmem();
  let availableBytes = os.freemem();
  try {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync('/proc/meminfo', 'utf8'));
    if (m) availableBytes = Number(m[1]) * 1024;
  } catch { /* not Linux: freemem is the best we have */ }
  return { totalBytes, availableBytes, usedBytes: Math.max(0, totalBytes - availableBytes) };
}

function cpuTimes() {
  return os.cpus().reduce((acc, c) => {
    const t = c.times;
    acc.idle += t.idle;
    acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return acc;
  }, { idle: 0, total: 0 });
}

/** CPU busy % over a short sample. */
async function cpu(sampleMs = 300) {
  const a = cpuTimes();
  await new Promise((r) => setTimeout(r, sampleMs));
  const b = cpuTimes();
  const total = b.total - a.total;
  const cpus = os.cpus();
  return {
    model: (cpus[0]?.model || 'Unknown').replace(/\s+/g, ' ').trim(),
    cores: cpus.length,
    usagePercent: total > 0 ? Math.round((1 - (b.idle - a.idle) / total) * 1000) / 10 : 0,
    loadAverage: os.loadavg().map((n) => Math.round(n * 100) / 100),
  };
}

async function systemInfo() {
  return {
    disks: getDiskUsage(),
    memory: memory(),
    cpu: await cpu(),
    uptimeSeconds: Math.round(os.uptime()),
    hostname: os.hostname(),
  };
}

/** SMART health of the disks behind hot/cold storage (from alpha-diskd, which runs smartctl). */
async function smart() {
  try {
    const r = await require('./diskd').smart();
    const failing = r.disks.filter((d) => d.passed === false);
    return { available: r.available, disks: r.disks, failing: failing.map((d) => d.name) };
  } catch (err) {
    return { available: false, disks: [], failing: [], error: err.message };
  }
}

async function resources() {
  const [base, health] = await Promise.all([systemInfo(), smart()]);
  return { ...base, smart: health, backup: require('./backup').summary() };
}

module.exports = { systemInfo, memory, smart, resources };
