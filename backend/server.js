const { createApp } = require('./app');
const { createTokenVerifier } = require('./lib/supabase');
const { createAdminClient } = require('./lib/admin-client');
const { createUserService } = require('./services/users');
const { createDataClientFactory } = require('./lib/data-client');
const { createPropertyService } = require('./services/properties');
const { createInspectionService } = require('./services/inspections');
const { createRentService } = require('./services/rents');
const { createRepairService } = require('./services/repairs');

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const verifyToken = createTokenVerifier({
  url: process.env.SUPABASE_URL,
  publicKey: process.env.SUPABASE_PUBLISHABLE_KEY,
});
const adminClient = createAdminClient({
  url: process.env.SUPABASE_URL,
  secretKey: process.env.SUPABASE_SECRET_KEY,
});
const userService = createUserService({
  adminClient,
  url: process.env.SUPABASE_URL,
  publicKey: process.env.SUPABASE_PUBLISHABLE_KEY,
});
const createDataClient = createDataClientFactory({
  url: process.env.SUPABASE_URL,
  publicKey: process.env.SUPABASE_PUBLISHABLE_KEY,
});
const propertyService = createPropertyService({
  createDataClient,
  deletionEnabled: process.env.PROPERTY_DELETE_ENABLED === 'true',
});
const inspectionService = createInspectionService({ createDataClient });
const rentService = createRentService({ createDataClient });
const repairService = createRepairService({ createDataClient });
const app = createApp({ verifyToken, userService, propertyService, inspectionService, rentService, repairService });

app.listen(port).on('listening', () => {
  console.log(`Server listening on port ${port}`);
});
