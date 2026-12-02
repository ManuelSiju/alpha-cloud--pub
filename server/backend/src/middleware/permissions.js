'use strict';

const { ForbiddenError } = require('../utils/errors');

function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') {
    return next(new ForbiddenError('Admin access required'));
  }
  next();
}

module.exports = { requireAdmin };
