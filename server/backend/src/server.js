'use strict';

require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { fork } = require('child_process');

const { initializeDatabase } = require('./config/database');
const { initializeStorage } = require('./config/storage');
const logger = require('./utils/logger');
const { errorHandler, notFoundHandler } = require('./utils/errors');
const { blockCrossSite } = require('./middleware/security');
const { requireSession } = require('./middleware/session');

const authRoutes = require('./routes/auth');
const filesRoutes = require('./routes/files');
const photosRoutes = require('./routes/photos');
const torrentsRoutes = require('./routes/torrents');
const storageRoutes = require('./routes/storage');
const adminRoutes = require('./routes/admin');

const { startStorageTieringJob } = require('./services/storageTiering');
const { startSessionCleanupJob } = require('./services/sessionService');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.set('trust proxy', 1);

// Other websites may not embed or read anything from this API (see
// middleware/security.js): the app is a native client and needs no CORS.
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-origin' },
}));
app.use(compression());
app.use(blockCrossSite);
// CORS only for an explicitly listed web origin (none by default; "*" is ignored).
const corsOrigins = (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim()).filter((o) => o && o !== '*');
if (corsOrigins.length) {
  app.use(cors({
    origin: corsOrigins,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Range', 'Tus-Resumable', 'Upload-Length', 'Upload-Offset', 'Upload-Metadata'],
    exposedHeaders: ['Location', 'Tus-Resumable', 'Upload-Offset', 'Upload-Length', 'X-File-Id', 'X-Session-Token', 'X-Session-Expires'],
  }));
}

// Behind `tailscale serve` every request comes from the same local address, so
// limit per Tailscale user instead of per IP. The header is set by Tailscale.
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  keyGenerator: (req) => req.headers['tailscale-user-login'] || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
}));

// JSON only: the app never sends forms, and refusing them closes off
// form-based cross-site requests.
app.use(express.json({ limit: '10mb', inflate: false }));

app.use((req, _res, next) => {
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    user: req.headers['tailscale-user-login'] || 'anonymous',
  });
  next();
});

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '1.0.0' });
});

// Everything except whoami and PIN setup/verify needs the session the app
// gets when the PIN is entered (audit M-2).
app.use('/api/v1', requireSession);

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/files', filesRoutes);
app.use('/api/v1/photos', photosRoutes);
app.use('/api/v1/torrents', torrentsRoutes);
app.use('/api/v1/storage', storageRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/users', require('./routes/users'));
app.use('/api/v1/activity', require('./routes/activity'));
app.use('/api/v1/uploads', require('./routes/uploads'));
app.use('/api/v1/folders', require('./routes/folders'));
app.use('/api/v1/shares', require('./routes/shares'));
app.use('/api/v1/notifications', require('./routes/notifications'));
app.use('/api/v1/disks', require('./routes/disks'));
app.use('/api/v1/system', require('./routes/system'));

app.use(notFoundHandler);
app.use(errorHandler);

const PLACEHOLDER_SECRETS = {
  PIN_SALT: ['', 'change-this-to-a-long-random-string', 'change-this-to-a-random-string-in-production', 'alpha-cloud-salt-change-in-production'],
  QB_PASSWORD: ['', 'change-this-password', 'adminadmin'],
};

function assertProductionSecrets() {
  if (process.env.NODE_ENV !== 'production') return;
  const bad = Object.entries(PLACEHOLDER_SECRETS)
    .filter(([key, placeholders]) => placeholders.includes(process.env[key] || ''))
    .map(([key]) => key);
  if (bad.length) {
    throw new Error(`Refusing to start: set real values for ${bad.join(', ')} in backend/.env`);
  }
  if (process.env.DEV_AUTH_BYPASS === 'true') {
    throw new Error('Refusing to start: DEV_AUTH_BYPASS=true is not allowed in production');
  }
}

// The background worker (src/worker.js) runs as a child process and is
// restarted if it ever exits, with a growing delay so a crash loop can't spin.
let worker = null;
let shuttingDown = false;
let workerRestarts = 0;

function startWorker() {
  if (process.env.START_WORKER === 'false') return;
  worker = fork(path.join(__dirname, 'worker.js'), [], { env: process.env });
  const startedAt = Date.now();
  worker.on('exit', (code, signal) => {
    worker = null;
    if (shuttingDown) return;
    workerRestarts = Date.now() - startedAt > 60_000 ? 0 : workerRestarts + 1;
    const delay = Math.min(1000 * 2 ** workerRestarts, 60_000);
    logger.warn('Worker exited; restarting', { code, signal, delayMs: delay });
    setTimeout(startWorker, delay);
  });
}

function shutdown(server, publicServer) {
  shuttingDown = true;
  logger.info('Shutting down');
  if (worker) worker.kill('SIGTERM');
  if (publicServer) publicServer.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
}

async function start() {
  try {
    assertProductionSecrets();
    await initializeDatabase();
    await initializeStorage();
    startStorageTieringJob();
    require('./services/spaceWatch').startSpaceWatch();
    require('./services/qbittorrent').startQbWatch();
    require('./services/backup').recoverRuns();
    require('./services/disks').startDiskWatch();
    require('./services/capabilities').logAtStartup();
    setInterval(() => require('./services/notify').prune(), 6 * 3600_000).unref();
    startSessionCleanupJob();

    const server = app.listen(PORT, HOST, () => {
      logger.info(`Alpha Cloud Server running on ${HOST}:${PORT}`);
    });
    // Node cuts any request off after 5 minutes by default, which kills big
    // video uploads on slow connections. The port is bound to localhost and
    // only reachable through `tailscale serve`, so no overall limit is needed;
    // idle sockets are still closed.
    server.requestTimeout = 0;
    server.timeout = 0;
    server.headersTimeout = 60_000;
    server.keepAliveTimeout = 65_000;

    // Public share links: a separate listener that serves only /s/... pages.
    let publicServer = null;
    if (process.env.PUBLIC_PORT !== '0') {
      publicServer = require('./publicServer').startPublicServer();
      require('./services/shares').startShareCleanup();
    }

    startWorker();
    process.on('SIGTERM', () => shutdown(server, publicServer));
    process.on('SIGINT', () => shutdown(server, publicServer));
  } catch (err) {
    logger.error('Failed to start server', { error: err.message });
    process.exit(1);
  }
}

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message, stack: err.stack });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { reason: String(reason) });
});

start();

module.exports = app;
