const express = require('express');
const { requireRoles } = require('../middleware/auth');
const { createPropertyService } = require('../services/properties');
const { createInspectionService } = require('../services/inspections');
const { createRentService } = require('../services/rents');
const { createRepairService } = require('../services/repairs');

function createPropertiesRouter(propertyService = createPropertyService({}), inspectionService = createInspectionService({}), rentService = createRentService({}), repairService = createRepairService({})) {
  const router = express.Router();
  router.use(requireRoles('admin', 'inspector'));
  router.get('/', async (req, res) => {
    const { page = 1, ...filters } = req.query;
    res.json(await propertyService.list(req.auth, page, filters));
  });
  router.get('/map', async (req, res) => res.json(await propertyService.listMapLocations(req.auth)));
  router.get('/:id/map-summary', async (req, res) => {
    const [summary, inspection] = await Promise.all([
      propertyService.getMapSummary(req.auth, req.params.id),
      inspectionService.latestCondition(req.auth, req.params.id),
    ]);
    res.json({ ...summary, ...inspection });
  });
  router.get('/:id', async (req, res) => {
    const result = await propertyService.get(req.auth, req.params.id);
    res.set('ETag', `"${result.property.updated_at}"`).json(result);
  });
  router.get('/:id/inspections', async (req, res) => {
    res.json(await inspectionService.list(req.auth, req.params.id, req.query.page ?? 1));
  });
  router.get('/:id/rents', requireRoles('admin'), async (req, res) => {
    res.json(await rentService.list(req.auth, req.params.id, req.query.page ?? 1));
  });
  router.post('/:id/rents', requireRoles('admin'), async (req, res) => {
    res.status(201).json(await rentService.create(req.auth, req.params.id, req.body, req.get('Idempotency-Key')));
  });
  router.get('/:id/repairs', async (req, res) => {
    res.json(await repairService.list(req.auth, req.params.id, req.query.page ?? 1));
  });
  router.patch('/:id/repairs/:repairId', requireRoles('admin'), async (req, res) => {
    res.json(await repairService.update(req.auth, req.params.id, req.params.repairId, req.body, req.get('If-Match')));
  });
  router.post('/', requireRoles('admin'), async (req, res) => {
    res.status(201).json(await propertyService.create(req.auth, req.body));
  });
  router.post('/:id/inspections', requireRoles('inspector'), async (req, res) => {
    const result = await inspectionService.create(req.auth, req.params.id, req.body, req.get('Idempotency-Key'));
    res.status(201).json(result);
  });
  router.patch('/:id/inspections/:inspectionId', requireRoles('inspector'), async (req, res) => {
    const { id, inspectionId } = req.params;
    res.json(await inspectionService.update(req.auth, id, inspectionId, req.body, req.get('If-Match')));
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
