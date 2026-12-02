'use strict';

// The public side of share links: the only thing reachable from the internet
// (through Tailscale Funnel on :10000 -> 127.0.0.1:3001). It is a separate
// Express app with nothing but these routes; the app API, admin routes and
// Tailscale identity headers are never looked at here.
//
//   GET  /s/:token            PIN page, or the shared files once unlocked
//   POST /s/:token/unlock     check the 6-digit PIN, set a session cookie
//   GET  /s/:token/v/:idx     view one photo or video
//   GET  /s/:token/f/:idx     the file (decrypted while streaming; ?dl=1 to download)
//   GET  /s/:token/t/:idx     its thumbnail
//   GET  /s/_/...             styles and fonts
//
// Defences: 256-bit random link tokens (only a hash is stored); per-link
// lockout after 5 wrong PINs for 30 minutes, counted before checking so
// parallel guesses can't get more tries; per-IP limits on requests, PIN
// attempts, unknown links and simultaneous downloads; slow scrypt run two at a
// time; small request bodies and short header timeouts; strict CSP, no
// referrer, no indexing; files that browsers could run (HTML, SVG...) are
// always downloaded, never shown.

const express = require('express');
const net = require('net');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { getDb } = require('./config/database');
const shares = require('./services/shares');
const shareCrypto = require('./services/shareCrypto');
const logger = require('./utils/logger');

const MAX_ATTEMPTS = 5;
const LOCK_MS = 30 * 60_000;
const MAX_STREAMS_PER_IP = 4;
const MAX_STREAMS_TOTAL = 32;
const COOKIE = 'alpha_share';
const INLINE = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|aac|ogg|wav|webm)|application\/pdf)$/;

// --- HTML ------------------------------------------------------------------------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
};

function page(title, body, { narrow = false } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} · Alpha Cloud</title>
<link rel="stylesheet" href="/s/_/app.css">
</head><body><main class="wrap${narrow ? ' narrow' : ''}">
<div class="brand">${ICONS.cloud}<b>Alpha Cloud</b></div>
${body}
<footer class="tiny">Shared privately from a family's Alpha Cloud. Don't pass this link on.</footer>
</main></body></html>`;
}

function minutesLeft(row, now = Date.now()) {
  return Math.max(1, Math.ceil((row.expires_at_ms - now) / 60_000));
}
function leftText(row) {
  const m = minutesLeft(row);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`;
}

function sizeText(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  const v = bytes / 1000 ** i;
  return `${parseFloat(v.toFixed(i === 0 || v >= 100 ? 0 : 1))} ${units[i]}`;
}

function messagePage(res, status, icon, title, text) {
  res.status(status).type('html').send(page(title, `<section class="card center">
<span class="icon-big${icon === 'off' ? ' err' : icon === 'clock' ? ' warn' : ''}">${ICONS[icon]}</span>
<h1>${esc(title)}</h1><p class="sub">${esc(text)}</p></section>`, { narrow: true }));
}

const notFound = (res) => messagePage(res, 404, 'off', 'Link not found', 'Check that you copied the whole link.');

function pinPage(res, row, token, { error = '', status = 200 } = {}) {
  res.status(status).type('html').send(page('Enter PIN', `<section class="card center">
<span class="icon-big">${ICONS.lock}</span>
<h1>Someone shared files with you</h1>
<p class="sub">Enter the 6-digit PIN they sent you. The link works for ${esc(leftText(row))} more.</p>
<form method="post" action="/s/${esc(token)}/unlock" autocomplete="off">
<label for="pin">PIN</label>
<input class="pin${error ? ' bad' : ''}" id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}"
  minlength="6" maxlength="6" required autofocus autocomplete="one-time-code" aria-describedby="err">
${error ? `<p class="error" id="err" role="alert">${esc(error)}</p>` : ''}
<button class="btn" type="submit">Open</button>
</form></section>`, { narrow: true }));
}

// --- Link state ------------------------------------------------------------------

/** The link row if it can still be opened; otherwise answers with the right page. */
function liveShare(req, res) {
  const row = shares.findByToken(req.params.token);
  if (!row) {
    notFound(res);
    return null;
  }
  const status = shares.statusOf(row);
  if (status === 'withdrawn') {
    messagePage(res, 410, 'off', 'This link was withdrawn', 'The person who shared it turned it off. Ask them for a new link.');
    return null;
  }
  if (status === 'expired') {
    messagePage(res, 410, 'clock', 'This link has expired', 'Links work for a short time only. Ask for a new one.');
    return null;
  }
  return row;
}

function readCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function sessionKey(req, row) {
  return shareCrypto.readSession(readCookie(req), row.id);
}

function fileRow(row, idx) {
  const n = Number(idx);
  if (!Number.isSafeInteger(n) || n < 0 || n >= row.file_count) return null;
  return getDb().prepare('SELECT * FROM share_files WHERE share_id = ? AND idx = ?').get(row.id, n) || null;
}

// --- App ---------------------------------------------------------------------------

/** True for addresses that can't be an internet visitor (loopback, private, CGNAT, link-local). */
function isLocalAddress(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (net.isIPv4(a)) {
    const [x, y] = a.split('.').map(Number);
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168)
      || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254) || x === 0;
  }
  if (net.isIPv6(a)) return /^(::1?$|f[cd]|fe[89ab])/i.test(a);
  return true;
}

/** "203.0.113.x" / "2001:db8:1:2::x": enough to tell visitors apart in logs, not to identify them. */
function shortIp(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (net.isIPv4(a)) return a.replace(/\.\d+$/, '.x');
  if (net.isIPv6(a)) return `${a.split(':').slice(0, 3).join(':')}::x`;
  return 'unknown';
}

/**
 * limits (per visitor IP): requests per minute, PIN tries and unknown-link
 * lookups per 15 minutes. Tests lower or raise them; localIsVisitor lets tests
 * (which connect from 127.0.0.1) count as visitors.
 */
function createPublicApp({ perMinute = 300, pinTries = 10, lookups = 40, localIsVisitor = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  // Tailscale Funnel connects from this machine; the visitor's address is in
  // X-Forwarded-For. Only trust that header from local/private addresses.
  app.set('trust proxy', ['loopback', 'uniquelocal']);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'"],
        mediaSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: { maxAge: 15552000, includeSubDomains: false },
  }));
  // The visitor's address comes from X-Forwarded-For set by Tailscale Funnel.
  // If Funnel ever stops passing it, every request would come from the Docker
  // gateway and per-IP limits would lock out all visitors at once. Then those
  // limits are skipped (the per-link PIN lockout still applies) and a warning
  // is logged once; `make doctor` reports it.
  let warnedNoVisitor = false;
  const visitorOf = (req) => {
    if (!isLocalAddress(req.ip) || localIsVisitor) return req.ip;
    if (!warnedNoVisitor) {
      warnedNoVisitor = true;
      logger.warn('public: no visitor address from Funnel; per-IP limits are off, per-link limits stay on', { from: shortIp(req.ip) });
    }
    return null;
  };

  app.use((req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-store');
    const m = req.path.match(/^\/s\/([^/]+)/);
    const visitor = visitorOf(req);
    logger.info(`public ${req.method} ${m && m[1] !== '_' ? '/s/<link>' : req.path.slice(0, 40)}`, {
      visitor: visitor ? shortIp(visitor) : 'none',
      forwarded: !!req.get('X-Forwarded-For'),
    });
    next();
  });

  const limit = (windowMs, max, extra = {}) => rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => visitorOf(req) || 'no-visitor',
    skip: (req) => !visitorOf(req),
    validate: { trustProxy: false, xForwardedForHeader: false },
    handler: (_req, res) => messagePage(res, 429, 'clock', 'Too many requests', 'Wait a few minutes, then try again.'),
    ...extra,
  });
  app.use(limit(60_000, perMinute));

  app.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));

  app.use('/s/_', express.static(path.join(__dirname, '../public/share'), {
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => res.set('Cache-Control', 'public, max-age=86400'),
  }));

  // Guessing links: only unknown/ended links count towards this limit.
  const lookupLimit = limit(15 * 60_000, lookups, { skipSuccessfulRequests: true });
  const pinLimit = limit(15 * 60_000, pinTries);
  // No compressed bodies (the PIN form never needs them; audit H-1).
  const body = express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 5, inflate: false });

  app.get('/s/:token', lookupLimit, (req, res) => {
    const row = liveShare(req, res);
    if (!row) return;
    if (!sessionKey(req, row)) return pinPage(res, row, req.params.token);
    const items = getDb().prepare('SELECT idx, name, mime_type, file_type, size_bytes, thumb_path FROM share_files WHERE share_id = ? ORDER BY idx').all(row.id);
    const t = esc(req.params.token);
    const cards = items.map((f) => {
      const viewable = (f.file_type === 'photo' || f.file_type === 'video') && INLINE.test(f.mime_type || '');
      const open = viewable ? `/s/${t}/v/${f.idx}` : `/s/${t}/f/${f.idx}?dl=1`;
      const thumb = f.thumb_path
        ? `<img src="/s/${t}/t/${f.idx}" alt="" loading="lazy">`
        : ICONS[f.file_type === 'video' ? 'film' : f.file_type === 'photo' ? 'image' : 'file'];
      return `<article class="item">
<a class="thumb" href="${open}" aria-label="${viewable ? 'Open' : 'Download'} ${esc(f.name)}">${thumb}${f.file_type === 'video' ? '<span class="play">Video</span>' : ''}</a>
<div class="meta"><div class="name" title="${esc(f.name)}">${esc(f.name)}</div>
<div class="row"><span class="size">${esc(sizeText(f.size_bytes))}</span></div>
<a class="btn secondary sm" href="/s/${t}/f/${f.idx}?dl=1">${ICONS.download}Download</a></div>
</article>`;
    }).join('\n');
    res.type('html').send(page(row.title, `<div class="head"><div>
<h1>${esc(row.title)}</h1>
<p class="sub">Shared by ${esc((row.creator_name || 'a family member').split(' ')[0])} · ${items.length} file${items.length === 1 ? '' : 's'} · ${esc(sizeText(row.total_bytes))}</p>
</div><span class="pill">Link ends in ${esc(leftText(row))}</span></div>
<section class="grid">${cards}</section>`));
  });

  app.post('/s/:token/unlock', pinLimit, body, async (req, res, next) => {
    try {
      const token = req.params.token;
      let row = liveShare(req, res);
      if (!row) return;
      const db = getDb();
      const now = Date.now();

      if (row.locked_until_ms && row.locked_until_ms > now) {
        const mins = Math.ceil((row.locked_until_ms - now) / 60_000);
        return messagePage(res, 429, 'lock', 'Too many wrong PINs', `This link is locked for ${mins} more minute${mins === 1 ? '' : 's'}.`);
      }
      if (row.locked_until_ms) {
        db.prepare('UPDATE shares SET failed_attempts = 0, locked_until_ms = NULL WHERE id = ?').run(row.id);
      }
      // Take a try before checking, so guesses sent all at once still only get five.
      const taken = db.prepare('UPDATE shares SET failed_attempts = failed_attempts + 1 WHERE id = ? AND failed_attempts < ?')
        .run(row.id, MAX_ATTEMPTS).changes;
      if (!taken) {
        db.prepare('UPDATE shares SET locked_until_ms = COALESCE(locked_until_ms, ?) WHERE id = ?').run(now + LOCK_MS, row.id);
        return messagePage(res, 429, 'lock', 'Too many wrong PINs', 'This link is locked for 30 minutes.');
      }

      const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
      const key = await shareCrypto.unlock(pin, {
        salt: row.pin_salt,
        verifier: row.pin_verifier,
        wrappedKey: row.wrapped_key,
      }, shares.aadFor(row.token_hash));

      row = shares.findById(row.id); // may have been withdrawn while we checked
      if (!row || shares.statusOf(row) !== 'active') return liveShare(req, res);

      if (!key) {
        const left = MAX_ATTEMPTS - row.failed_attempts;
        if (left <= 0) {
          db.prepare('UPDATE shares SET locked_until_ms = ? WHERE id = ?').run(Date.now() + LOCK_MS, row.id);
          return messagePage(res, 429, 'lock', 'Too many wrong PINs', 'This link is locked for 30 minutes.');
        }
        return pinPage(res, row, token, {
          status: 401,
          error: `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left before the link locks for 30 minutes.`,
        });
      }

      db.prepare('UPDATE shares SET failed_attempts = 0, opens = opens + 1, last_opened_ms = ? WHERE id = ?').run(Date.now(), row.id);
      const session = shareCrypto.makeSession(row.id, key, row.expires_at_ms);
      key.fill(0);
      res.cookie(COOKIE, session, {
        httpOnly: true,
        secure: true,
        sameSite: 'strict',
        path: `/s/${token}`,
        maxAge: Math.max(0, row.expires_at_ms - Date.now()),
      });
      res.redirect(303, `/s/${token}`);
    } catch (err) { next(err); }
  });

  // Everything below needs an unlocked session.
  function withFile(req, res) {
    const row = liveShare(req, res);
    if (!row) return null;
    const key = sessionKey(req, row);
    if (!key) {
      res.redirect(303, `/s/${req.params.token}`);
      return null;
    }
    const file = fileRow(row, req.params.idx);
    if (!file) {
      notFound(res);
      return null;
    }
    return { row, key, file };
  }

  app.get('/s/:token/v/:idx', (req, res) => {
    const ctx = withFile(req, res);
    if (!ctx) return;
    const { file } = ctx;
    const t = esc(req.params.token);
    const src = `/s/${t}/f/${file.idx}`;
    const media = file.file_type === 'video'
      ? `<video src="${src}" controls playsinline preload="metadata"></video>`
      : `<img src="${src}" alt="${esc(file.name)}">`;
    res.type('html').send(page(file.name, `<div class="viewer">
<div class="row"><a class="btn secondary sm" href="/s/${t}">Back</a><span class="name">${esc(file.name)}</span></div>
${media}
<div class="row"><a class="btn" href="${src}?dl=1">${ICONS.download}Download · ${esc(sizeText(file.size_bytes))}</a></div>
</div>`));
  });

  // At most a few downloads at a time from one address, and a cap for all
  // visitors together (which also covers the case of no visitor address).
  const streams = new Map();
  let totalStreams = 0;
  function streamSlot(req, res) {
    const key = visitorOf(req) || 'no-visitor';
    const n = streams.get(key) || 0;
    if ((visitorOf(req) && n >= MAX_STREAMS_PER_IP) || totalStreams >= MAX_STREAMS_TOTAL) {
      res.status(429).type('text/plain').send('Too many downloads at once');
      return false;
    }
    streams.set(key, n + 1);
    totalStreams++;
    res.once('close', () => {
      totalStreams--;
      const left = (streams.get(key) || 1) - 1;
      if (left > 0) streams.set(key, left); else streams.delete(key);
    });
    return true;
  }

  function sendEncrypted(req, res, { encPath, prefix, size, type, name, download, key }) {
    if (!fs.existsSync(encPath)) return notFound(res);
    if (!streamSlot(req, res)) return;
    const inline = !download && INLINE.test(type || '');
    res.set({
      'Content-Type': inline ? type : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Accept-Ranges': 'bytes',
      // A shared file never gets to run scripts on this site.
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    let start = 0;
    let end = size - 1;
    const range = req.headers.range;
    if (range && size > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || (m[1] === '' && m[2] === '')) {
        res.set('Content-Range', `bytes */${size}`);
        return res.status(416).end();
      }
      if (m[1] === '') {
        start = Math.max(0, size - Number(m[2]));
      } else {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      }
      if (start > end || start >= size) {
        res.set('Content-Range', `bytes */${size}`);
        return res.status(416).end();
      }
      res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.set('Content-Length', String(size ? end - start + 1 : 0));
    if (req.method === 'HEAD') return res.end();
    const out = shareCrypto.decryptRange(encPath, key, prefix, size, start, end);
    out.on('error', (err) => {
      logger.warn('Share decrypt failed', { error: err.message });
      res.destroy();
    });
    res.on('close', () => out.destroy());
    out.pipe(res);
  }

  app.get('/s/:token/f/:idx', (req, res) => {
    const ctx = withFile(req, res);
    if (!ctx) return;
    const { file, key } = ctx;
    sendEncrypted(req, res, {
      encPath: file.enc_path, prefix: file.nonce_prefix, size: file.size_bytes,
      type: file.mime_type, name: file.name, download: req.query.dl === '1', key,
    });
  });

  app.get('/s/:token/t/:idx', (req, res) => {
    const ctx = withFile(req, res);
    if (!ctx) return;
    const { file, key } = ctx;
    if (!file.thumb_path) return notFound(res);
    sendEncrypted(req, res, {
      encPath: file.thumb_path, prefix: file.thumb_prefix, size: file.thumb_size,
      type: 'image/jpeg', name: 'thumbnail.jpg', download: false, key,
    });
  });

  app.use((_req, res) => notFound(res));
  app.use((err, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    // Bad or oversized request bodies are the visitor's problem, not ours.
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) logger.error('Public share error', { error: err.message });
    messagePage(res, status, 'off', status === 500 ? 'Something went wrong' : 'That request was not accepted',
      'Try again in a moment.');
  });
  return app;
}

/** Starts the public listener with tight connection limits. */
function startPublicServer(port = Number(process.env.PUBLIC_PORT) || 3001, host = process.env.HOST || '0.0.0.0') {
  const server = createPublicApp().listen(port, host, () => {
    logger.info(`Public share links on ${host}:${port}`, { url: shares.publicBaseUrl() || 'not set (make funnel)' });
  });
  server.maxConnections = 256;
  server.headersTimeout = 10_000;
  server.requestTimeout = 20_000; // whole request (not the download) must arrive within this
  server.keepAliveTimeout = 5_000;
  server.setTimeout(120_000); // idle sockets
  return server;
}

module.exports = { createPublicApp, startPublicServer, isLocalAddress, shortIp };
