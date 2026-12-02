'use strict';

// Defences for the tailnet API.
//
// Identity on this API is "which tailnet device is asking": `tailscale serve`
// adds Tailscale-User-Login to every request from a family device. That also
// covers requests a *web page* makes from a browser on a family laptop or
// phone. So:
//
// 1. blockCrossSite: browsers mark requests a page from another site makes
//    (Sec-Fetch-Site, Origin). The app is a native client and never sends
//    those, so cross-site browser requests that could change something are
//    refused, and no CORS headers are sent (other sites can't read answers).
// 2. isTrustedSource: the identity headers are believed only from the
//    connection `tailscale serve` makes (loopback, or Docker's gateway when
//    the server runs in a container). Another container, such as
//    qBittorrent, can't forge a login.
// 3. fileHeaders: uploaded files are never run by a browser on this origin
//    (an SVG or HTML file with a script in it is downloaded, not shown).

const fs = require('fs');
const logger = require('../utils/logger');

const SAFE_INLINE = /^(image\/(jpeg|png|gif|webp|avif|heic|heif)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+)$/i;

function blockCrossSite(req, res, next) {
  const site = req.get('Sec-Fetch-Site');
  const origin = req.get('Origin');
  const readOnly = req.method === 'GET' || req.method === 'HEAD';
  const crossSite = site === 'cross-site' || site === 'same-site';
  // A link opened in a browser (e.g. a "Share" download link) is a plain
  // top-level navigation: allowed for reading. Everything else from another
  // site, or anything that would change data, is not.
  const navigation = readOnly && req.get('Sec-Fetch-Mode') === 'navigate' && req.get('Sec-Fetch-Dest') === 'document';
  let foreignOrigin = false;
  if (origin && origin !== 'null') {
    try {
      foreignOrigin = new URL(origin).host !== req.get('Host');
    } catch {
      foreignOrigin = true;
    }
  } else if (origin === 'null') {
    foreignOrigin = true;
  }
  if ((crossSite && !navigation) || (!readOnly && foreignOrigin)) {
    logger.warn('Blocked a cross-site browser request', { method: req.method, path: req.path, site, origin });
    return res.status(403).json({ error: 'Requests from other websites are not allowed', code: 'CROSS_SITE' });
  }
  next();
}

/** IPv4 default gateway of this machine/container (from /proc/net/route), or null. */
function defaultGateway() {
  try {
    for (const line of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const [, dest, gw] = line.trim().split(/\s+/);
      if (dest === '00000000' && gw && gw !== '00000000') {
        const b = Buffer.from(gw, 'hex');
        return `${b[3]}.${b[2]}.${b[1]}.${b[0]}`;
      }
    }
  } catch { /* not Linux */ }
  return null;
}

let trusted = null;
function trustedAddresses() {
  if (trusted) return trusted;
  const list = ['127.0.0.1', '::1'];
  // In Docker, `tailscale serve` -> 127.0.0.1:3000 on the host arrives from
  // the bridge's gateway address.
  const gw = process.env.TRUSTED_PROXY_IP || defaultGateway();
  if (gw) list.push(gw);
  trusted = new Set(list);
  logger.info('Tailscale identity accepted from', { addresses: [...trusted] });
  return trusted;
}

/** True if this connection may carry Tailscale identity headers. */
function isTrustedSource(req) {
  const raw = req.socket?.remoteAddress || '';
  const addr = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return trustedAddresses().has(addr);
}

/**
 * Headers for sending an uploaded file. Only photos, videos and audio are
 * shown inline; anything else is a download. Either way the browser may not
 * run anything in it.
 */
function fileHeaders(res, mimeType, filename, { download = false } = {}) {
  const inline = !download && SAFE_INLINE.test(mimeType || '');
  res.setHeader('Content-Type', inline ? mimeType : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  if (!inline || download) {
    const name = String(filename || 'download');
    res.setHeader('Content-Disposition',
      `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  return inline;
}

module.exports = { blockCrossSite, isTrustedSource, fileHeaders, SAFE_INLINE, _resetTrusted: () => { trusted = null; } };
