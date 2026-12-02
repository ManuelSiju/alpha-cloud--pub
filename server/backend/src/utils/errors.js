'use strict';

const logger = require('./logger');

class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(`${resource} not found`, 404, 'NOT_FOUND');
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR');
    this.details = details;
  }
}

class TooManyRequestsError extends AppError {
  constructor(message, details) {
    super(message, 429, 'TOO_MANY_ATTEMPTS');
    if (details) this.details = details;
  }
}

// A feature that needs something this server doesn't have (a host helper,
// a tool, a second disk...). Never a crash: the app hides what isn't there.
class NotAvailableError extends AppError {
  constructor(feature, reason) {
    super('Not available on this server', 501, 'NOT_AVAILABLE');
    this.details = { feature, reason };
  }
}

// Multer reports upload problems with its own error type; map them to 4xx.
const MULTER_STATUS = { LIMIT_FILE_SIZE: 413, LIMIT_FILE_COUNT: 413, LIMIT_PART_COUNT: 413 };

function errorHandler(err, req, res, _next) {
  if (err.name === 'MulterError') {
    return res.status(MULTER_STATUS[err.code] || 400).json({ error: err.message, code: err.code });
  }

  if (err.isOperational) {
    const response = { error: err.message, code: err.code };
    if (err.details) response.details = err.details;
    return res.status(err.statusCode).json(response);
  }

  logger.error('Unhandled error', {
    message: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    user: req.user?.email,
  });

  res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found`, code: 'NOT_FOUND' });
}

module.exports = {
  AppError,
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ValidationError,
  TooManyRequestsError,
  NotAvailableError,
  errorHandler,
  notFoundHandler,
};
