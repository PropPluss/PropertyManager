const { ApiError, unauthorized, forbidden } = require('../lib/errors');

function requireAuth(verifyToken) {
  return async function authenticate(req, _res, next) {
    try {
      let headerCount = 0;
      for (let index = 0; index < req.rawHeaders.length; index += 2) {
        if (req.rawHeaders[index].toLowerCase() === 'authorization') headerCount++;
      }
      const match = /^Bearer +([^\s,]+)$/i.exec(req.headers.authorization || '');
      if (headerCount !== 1 || !match) throw unauthorized();

      req.auth = await verifyToken(match[1]);
      if (!['admin', 'inspector'].includes(req.auth.role)) throw forbidden();
      next();
    } catch (error) {
      next(error);
    }
  };
}

function requireRoles(...roles) {
  if (!roles.length || roles.some(role => !['admin', 'inspector'].includes(role))) {
    throw new Error('Explicit supported roles are required.');
  }
  return function authorize(req, _res, next) {
    if (!req.auth) return next(unauthorized());
    if (!roles.includes(req.auth.role)) return next(forbidden());
    next();
  };
}

function requirePasswordChanged(req, _res, next) {
  if (req.auth.mustChangePassword) {
    return next(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Schimbă parola temporară pentru a continua.'));
  }
  next();
}

module.exports = { requireAuth, requireRoles, requirePasswordChanged };
