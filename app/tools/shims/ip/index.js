'use strict';
// Minimal replacement for the unmaintained `ip` package. Only address() is used.
const os = require('os');

function address(name, family) {
  const want = String(family || 'ipv4').toLowerCase() === 'ipv6' ? 'IPv6' : 'IPv4';
  const ifaces = os.networkInterfaces();
  const names = name && ifaces[name] ? [name] : Object.keys(ifaces);
  for (const n of names) {
    for (const info of ifaces[n] || []) {
      const fam = typeof info.family === 'number' ? `IPv${info.family}` : info.family;
      if (fam === want && !info.internal) {
        return info.address;
      }
    }
  }
  return want === 'IPv6' ? '::1' : '127.0.0.1';
}

module.exports = { address };
