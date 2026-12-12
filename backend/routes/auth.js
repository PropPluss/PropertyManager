const express = require('express');
const { requireRoles } = require('../middleware/auth');

function createAuthRouter() {
  const router = express.Router();
  router.get('/me', requireRoles('admin', 'inspector'), (req, res) => {
    res.json({
      user: {
        id: req.auth.userId,
        email: req.auth.email,
        role: req.auth.role,
      },
    });
  });
  return router;
}

module.exports = { createAuthRouter };
