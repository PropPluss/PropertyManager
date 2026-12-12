class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

function unauthorized() {
  return new ApiError(401, 'UNAUTHORIZED', 'Autentificarea este necesară. Intră din nou în cont.');
}

function forbidden() {
  return new ApiError(403, 'FORBIDDEN', 'Contul tău nu are permisiunea necesară.');
}

function authUnavailable() {
  return new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Verificarea accesului este temporar indisponibilă. Încearcă din nou.');
}

module.exports = { ApiError, unauthorized, forbidden, authUnavailable };
