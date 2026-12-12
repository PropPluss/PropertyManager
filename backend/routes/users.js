const express = require('express');

function createUsersRouter(userService) {
  const router = express.Router();
  router.get('/', async (req, res) => res.json(await userService.list(req.query.page || 1)));
  router.post('/', async (req, res) => res.status(201).json(await userService.create(req.body)));
  router.patch('/:id', async (req, res) => res.json(await userService.update(req.params.id, req.body)));
  router.put('/:id/status', async (req, res) => res.json(await userService.setEnabled(req.params.id, req.body)));
  router.post('/:id/reset-password', async (req, res) => res.json(await userService.resetPassword(req.params.id)));
  return router;
}

module.exports = { createUsersRouter };
