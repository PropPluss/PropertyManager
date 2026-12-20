const express = require('express');
const { ApiError } = require('./lib/errors');
const { requireAuth, requireRoles, requirePasswordChanged } = require('./middleware/auth');
const { createAuthRouter } = require('./routes/auth');
const { createUsersRouter } = require('./routes/users');
const { createUserService } = require('./services/users');
const { createPropertiesRouter } = require('./routes/properties');

function createApp({ verifyToken, userService = createUserService({}), propertyService, inspectionService, rentService, repairService }) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(requireAuth(verifyToken));
  api.use(express.json({ limit: '100kb' }));
  api.use('/auth', createAuthRouter(userService));
  api.use(requirePasswordChanged);
  api.use('/users', requireRoles('admin'), createUsersRouter(userService));
  api.use('/properties', createPropertiesRouter(propertyService, inspectionService, rentService, repairService));
  app.use('/api', api);
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resursa nu a fost găsită.' } });
  });
  app.use((error, _req, res, _next) => {
    if (error instanceof ApiError) {
      if (error.status === 401) res.set('WWW-Authenticate', 'Bearer');
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
      });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Datele trimise nu sunt valide.' } });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'REQUEST_TOO_LARGE', message: 'Cererea este prea mare.' } });
    }
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Cererea nu a putut fi procesată.' } });
  });
  return app;
}

module.exports = { createApp };
