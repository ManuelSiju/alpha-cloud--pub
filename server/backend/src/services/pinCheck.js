'use strict';

// The app PIN check, shared by PIN verify and actions that ask for the PIN
// again (turning qBittorrent on).

const crypto = require('crypto');
const { hashPin } = require('../utils/helpers');
const { UnauthorizedError, TooManyRequestsError, ValidationError } = require('../utils/errors');
const pinLockout = require('./pinLockout');
const User = require('../models/User');

const PIN_PATTERN = /^\d{4}$/;

function pinMatches(pin, storedHash) {
  const a = Buffer.from(hashPin(pin), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Throws if the user is locked out, or if `pin` is wrong (recording the failure).
function checkPinOrThrow(userId, pin, storedHash) {
  const retryAfterSeconds = pinLockout.getRetryAfterSeconds(userId);
  if (retryAfterSeconds > 0) {
    throw new TooManyRequestsError('Too many incorrect PIN attempts', { retryAfterSeconds });
  }
  if (!pinMatches(pin, storedHash)) {
    const result = pinLockout.recordFailure(userId);
    if (result.retryAfterSeconds > 0) {
      throw new TooManyRequestsError('Too many incorrect PIN attempts', result);
    }
    const err = new UnauthorizedError('Incorrect PIN');
    err.details = result;
    throw err;
  }
  pinLockout.recordSuccess(userId);
}

/** Throws unless `pin` is this user's PIN (with the usual lockout). */
function requirePin(userId, pin) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) throw new ValidationError('Enter your 4-digit PIN');
  const user = User.findById(userId);
  if (!user?.pin_hash) throw new ValidationError('No PIN configured. Set up PIN first.');
  checkPinOrThrow(userId, pin, user.pin_hash);
}

module.exports = { PIN_PATTERN, pinMatches, checkPinOrThrow, requirePin };
