const express = require('express');
const { requireRoles } = require('../middleware/auth');
const { createPropertyService } = require('../services/properties');

function createPropertiesRouter(propertyService = createPropertyService({})) {
  const router = express.Router();
  router.use(requireRoles('admin', 'inspector'));
  router.get('/', async (req, res) => res.json(await propertyService.list(req.auth, req.query.page || 1)));
  router.get('/map', async (req, res) => res.json(await propertyService.listMapLocations(req.auth)));
  router.get('/:id', async (req, res) => {
    const result = await propertyService.get(req.auth, req.params.id);
    res.set('ETag', `"${result.property.updated_at}"`).json(result);
  });
  router.post('/', requireRoles('admin'), async (req, res) => {
    res.status(201).json(await propertyService.create(req.auth, req.body));
  });
  router.patch('/:id', requireRoles('admin'), async (req, res) => {
    res.json(await propertyService.update(req.auth, req.params.id, req.body, req.get('If-Match')));
  });
  router.delete('/:id', requireRoles('admin'), async (req, res) => {
    await propertyService.remove(req.auth, req.params.id, req.get('If-Match'));
    res.status(204).end();
  });
  return router;
}

module.exports = { createPropertiesRouter };
