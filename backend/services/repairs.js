const { ApiError, unauthorized } = require('../lib/errors');
const { isUuid, normalizeAmount } = require('../lib/validation');

const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['pending', 'in_progress', 'resolved'];
const PAGE_SIZE = 20;

function invalid(fields) {
  return new ApiError(400, 'INVALID_REPAIR', 'Verifică datele reparației.', fields);
}

function requireFields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length
    || Object.keys(body).some(field => !allowed.includes(field))) throw invalid();
}

function optionalCost(value, field, fields) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null;
  const amount = normalizeAmount(value);
  if (amount === null) fields[field] = 'Introdu o sumă nenegativă, cu cel mult două zecimale și 30 de cifre întregi.';
  return amount;
}

function validateCreate(body) {
  requireFields(body, ['title', 'description', 'priority', 'inspection_id', 'estimated_cost']);
  const fields = {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!title || title.length > 200 || title.includes('\0')) fields.title = 'Introdu un titlu de maximum 200 de caractere.';
  if (!description || description.length > 10000 || description.includes('\0')) fields.description = 'Introdu o descriere de maximum 10.000 de caractere.';
  if (!PRIORITIES.includes(body.priority)) fields.priority = 'Alege prioritatea.';
  if (body.inspection_id != null && !isUuid(body.inspection_id)) fields.inspection_id = 'Inspecția selectată nu este validă.';
  const estimatedCost = optionalCost(body.estimated_cost, 'estimated_cost', fields);
  if (Object.keys(fields).length) throw invalid(fields);
  return { title, description, priority: body.priority, inspection_id: body.inspection_id ?? null, estimated_cost: estimatedCost };
}

function validateUpdate(body) {
  requireFields(body, ['status', 'actual_cost']);
  const fields = {};
  if (Object.hasOwn(body, 'status') && !STATUSES.includes(body.status)) fields.status = 'Alege starea reparației.';
  const actualCost = optionalCost(body.actual_cost, 'actual_cost', fields);
  if (Object.keys(fields).length) throw invalid(fields);
  return { status: body.status ?? null, actual_cost: actualCost, set_cost: Object.hasOwn(body, 'actual_cost') };
}

function unavailable(mutation = false) {
  return new ApiError(503, 'REPAIR_SERVICE_UNAVAILABLE', mutation
    ? 'Salvarea reparației nu a putut fi confirmată. Reîncearcă aceeași salvare sau verifică lista.'
    : 'Reparațiile nu pot fi încărcate momentan. Încearcă din nou.');
}

function resultOrThrow({ data, error, status }, operation) {
  if (!error) return data;
  if (status === 401) throw unauthorized();
  if (error.code === '42501' || status === 403) throw new ApiError(403, 'DATA_ACCESS_DENIED', 'Contul nu poate accesa sau modifica aceste reparații.');
  if (['PGRST202', '42883'].includes(error.code)) {
    throw new ApiError(503, 'REPAIR_MANAGEMENT_NOT_CONFIGURED', 'Gestionarea reparațiilor nu este configurată. Contactează administratorul.');
  }
  if (['P0002', '23503'].includes(error.code)) {
    throw operation === 'update'
      ? new ApiError(404, 'REPAIR_NOT_FOUND', 'Reparația nu a fost găsită.')
      : new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
  }
  if (error.code === '23505') throw new ApiError(409, 'REPAIR_CONFLICT', 'Cererea este deja asociată unei alte reparații. Verifică lista.');
  if (error.code === '40001') throw new ApiError(409, 'REPAIR_MODIFIED', 'Reparația a fost modificată. Revino la listă și deschide din nou reparația.');
  if (['22001', '22003', '22023', '22P02', '23502', '23514'].includes(error.code)) {
    throw new ApiError(400, 'INVALID_REPAIR', 'Datele reparației sau inspecția asociată nu sunt valide.');
  }
  throw unavailable(operation !== 'list');
}

function createRepairService({ createDataClient }) {
  function client(auth, id) {
    if (!isUuid(id)) throw new ApiError(400, 'INVALID_PROPERTY_ID', 'Identificatorul proprietății nu este valid.');
    if (!createDataClient) throw unavailable();
    return createDataClient(auth.accessToken);
  }

  async function list(auth, propertyId, page = 1) {
    const db = client(auth, propertyId);
    if (!['string', 'number'].includes(typeof page) || !/^[1-9]\d{0,5}$/.test(String(page))) {
      throw new ApiError(400, 'INVALID_PAGE', 'Pagina nu este validă.');
    }
    const data = resultOrThrow(await db.rpc('property_repairs', {
      p_property_id: propertyId, p_offset: (Number(page) - 1) * PAGE_SIZE,
    }).retry(false), 'list');
    if (data === null) throw new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
    if (!Array.isArray(data?.repairs) || !data.counts) throw unavailable();
    return { repairs: data.repairs.slice(0, PAGE_SIZE), counts: data.counts, page: Number(page), hasMore: data.repairs.length > PAGE_SIZE };
  }

  async function create(auth, propertyId, body, requestId) {
    const db = client(auth, propertyId);
    if (!isUuid(requestId)) throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', 'Identificatorul cererii nu este valid. Redeschide formularul.');
    const values = validateCreate(body);
    const repair = resultOrThrow(await db.rpc('report_property_repair', {
      p_property_id: propertyId, p_request_id: requestId, p_inspection_id: values.inspection_id,
      p_title: values.title, p_description: values.description, p_priority: values.priority, p_estimated_cost: values.estimated_cost,
    }).retry(false), 'create');
    if (!repair?.id) throw unavailable(true);
    return { repair };
  }

  async function update(auth, propertyId, repairId, body, versionHeader) {
    const db = client(auth, propertyId);
    if (!isUuid(repairId)) throw new ApiError(400, 'INVALID_REPAIR_ID', 'Identificatorul reparației nu este valid.');
    const version = /^"(\d{1,10})"$/.exec(versionHeader || '')?.[1];
    if (!version) throw new ApiError(400, 'REPAIR_VERSION_REQUIRED', 'Redeschide reparația înainte de a o modifica.');
    const values = validateUpdate(body);
    const repair = resultOrThrow(await db.rpc('update_property_repair', {
      p_property_id: propertyId, p_repair_id: repairId, p_version: version,
      p_status: values.status, p_actual_cost: values.actual_cost, p_set_cost: values.set_cost,
    }).retry(false), 'update');
    if (!repair?.id) throw unavailable(true);
    return { repair };
  }

  return { list, create, update };
}

module.exports = { createRepairService };
