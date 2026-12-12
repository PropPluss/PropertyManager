const express = require('express');
const { requireRoles } = require('../middleware/auth');

function createAuthRouter(userService) {
  const router = express.Router();
  router.get('/me', requireRoles('admin', 'inspector'), (req, res) => {
    res.json({
      user: {
        id: req.auth.userId,
        email: req.auth.email,
        role: req.auth.role,
        displayName: req.auth.displayName,
        mustChangePassword: req.auth.mustChangePassword,
      },
    });
  });
  router.put('/password', requireRoles('admin', 'inspector'), async (req, res) => {
    await userService.changePassword(req.auth, req.body);
    res.status(204).end();
  });
  return router;
}

module.exports = { createAuthRouter };
