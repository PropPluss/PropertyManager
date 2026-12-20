const { randomUUID } = require('node:crypto');
const { ApiError, unauthorized } = require('../lib/errors');
const { isUuid, isCalendarDate, readTimestampVersion, nextTimestamp } = require('../lib/validation');
const { validateRepairReport } = require('./repairs');

const INSPECTION_COLUMNS = 'id,property_id,inspector_id,inspection_date,technical_condition,observations,created_at,updated_at';
const EDITABLE_FIELDS = ['technical_condition', 'observations'];
const CREATE_FIELDS = ['inspection_date', ...EDITABLE_FIELDS, 'repair'];
const TECHNICAL_CONDITIONS = ['good', 'fair', 'poor'];
const PAGE_SIZE = 20;
const inspectionDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' });

function validateInspection(body, updating = false) {
  const allowedFields = updating ? EDITABLE_FIELDS : CREATE_FIELDS;
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(field => !allowedFields.includes(field))
    || (updating && !Object.keys(body).length)) {
    throw new ApiError(400, 'INVALID_INSPECTION', 'Câmpurile inspecției nu sunt valide.');
  }

  const { inspection_date, technical_condition, observations } = body;
  const fields = {};
  if (!updating && !isCalendarDate(inspection_date)) fields.inspection_date = 'Introdu o dată calendaristică validă.';
  if ((!updating || Object.hasOwn(body, 'technical_condition')) && !TECHNICAL_CONDITIONS.includes(technical_condition)) {
    fields.technical_condition = 'Alege starea tehnică.';
  }
  if (observations != null && (typeof observations !== 'string' || observations.includes('\0'))) {
    fields.observations = 'Introdu observațiile ca text.';
  }
  if (Object.keys(fields).length) {
    throw new ApiError(400, 'INVALID_INSPECTION', 'Verifică datele marcate în formular.', fields);
  }
  const values = { ...body };
  if (!updating || Object.hasOwn(body, 'observations')) values.observations = observations?.trim() || null;
  return values;
}

function validatePropertyId(id) {
  if (!isUuid(id)) throw new ApiError(400, 'INVALID_PROPERTY_ID', 'Identificatorul proprietății nu este valid.');
}

function propertyNotFound() {
  return new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
}

function serviceUnavailable(operation) {
  const message = operation === 'list'
    ? 'Istoricul inspecțiilor nu poate fi încărcat momentan. Încearcă din nou.'
    : 'Salvarea nu a putut fi confirmată. Încearcă din nou.';
  return new ApiError(503, 'INSPECTION_SERVICE_UNAVAILABLE', message);
}

function checkDatabaseError({ error, status }, operation = 'create') {
  if (!error) return;
  if (status === 401) throw unauthorized();
  if (error.code === '42501' || status === 403) {
    const messages = {
      create: 'Contul nu poate înregistra această inspecție.',
      update: 'Contul nu poate modifica această inspecție.',
      list: 'Contul nu poate consulta istoricul inspecțiilor.',
    };
    throw new ApiError(403, 'DATA_ACCESS_DENIED', messages[operation]);
  }
  if (operation === 'create') {
    if (error.code === '23503') throw propertyNotFound();
    if (error.code === '23505') {
      throw new ApiError(409, 'INSPECTION_CONFLICT', 'Cererea este deja asociată unei alte înregistrări. Deschide un formular nou pentru o altă inspecție.');
    }
    if (error.code === '22003') {
      throw new ApiError(400, 'INVALID_REPAIR', 'Costul estimat nu poate fi salvat.', { estimated_cost: 'Introdu o sumă mai mică.' });
    }
  }
  if (operation !== 'list' && ['23514', '23502', '22001', '22007', '22023', '22P02'].includes(error.code)) {
    throw new ApiError(400, 'INVALID_INSPECTION', 'Datele inspecției nu respectă cerințele bazei de date.');
  }
  throw serviceUnavailable(operation);
}

function createInspectionService({ createDataClient }) {
  function client(auth, operation) {
    if (!createDataClient) throw serviceUnavailable(operation);
    return createDataClient(auth.accessToken);
  }

  async function create(auth, propertyId, body, requestId) {
    validatePropertyId(propertyId);
    if (requestId !== undefined && !isUuid(requestId)) {
      throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', 'Identificatorul cererii nu este valid.');
    }
    const { inspection_date, technical_condition, observations, repair } = validateInspection(body);
    const repairReport = repair == null ? null : validateRepairReport(repair);
    const result = await client(auth, 'create').rpc('register_property_inspection', {
      p_property_id: propertyId, p_request_id: requestId ?? randomUUID(),
      p_inspection_date: inspection_date, p_technical_condition: technical_condition,
      p_observations: observations, p_repair: repairReport,
    }).retry(false);
    checkDatabaseError(result);
    if (!result.data?.inspection?.id || (repairReport && !result.data.repair?.id)) throw serviceUnavailable('create');
    return result.data;
  }

  async function list(auth, propertyId, page = 1) {
    validatePropertyId(propertyId);
    if (!/^[1-9]\d{0,5}$/.test(String(page))) throw new ApiError(400, 'INVALID_PAGE', 'Pagina nu este validă.');
    const result = await client(auth, 'list').rpc('property_inspection_history', {
      p_property_id: propertyId, p_offset: (Number(page) - 1) * PAGE_SIZE,
    }).retry(false);
    checkDatabaseError(result, 'list');
    if (result.data === null) throw propertyNotFound();

    const inspections = result.data.slice(0, PAGE_SIZE).map(inspection => ({
      ...inspection,
      canEdit: auth.role === 'inspector' && inspection.inspector_id === auth.userId,
    }));
    return { inspections, page: Number(page), hasMore: result.data.length > PAGE_SIZE };
  }

  async function latestCondition(auth, propertyId) {
    const today = inspectionDate.format(new Date());
    // History includes inspections by other inspectors and is ordered newest first.
    for (let page = 1; ; page += 1) {
      const { inspections, hasMore } = await list(auth, propertyId, page);
      const inspection = inspections.find(row => row.inspection_date && row.inspection_date <= today);
      if (inspection) {
        const condition = TECHNICAL_CONDITIONS.includes(inspection.technical_condition)
          ? inspection.technical_condition : 'unknown';
        return { condition, lastInspectionDate: inspection.inspection_date };
      }
      if (!hasMore) return { condition: 'uninspected', lastInspectionDate: null };
    }
  }

  async function update(auth, propertyId, inspectionId, body, versionHeader) {
    validatePropertyId(propertyId);
    if (!isUuid(inspectionId)) throw new ApiError(400, 'INVALID_INSPECTION_ID', 'Identificatorul inspecției nu este valid.');
    const values = validateInspection(body, true);
    const version = readTimestampVersion(versionHeader);
    if (!version && versionHeader !== '"unversioned"') {
      throw new ApiError(400, 'INSPECTION_VERSION_REQUIRED', 'Redeschide inspecția înainte de a o modifica.');
    }

    const db = client(auth, 'update');
    const ownInspection = query => query.eq('id', inspectionId)
      .eq('property_id', propertyId).eq('inspector_id', auth.userId);
    const changes = ownInspection(db.from('inspections').update({ ...values, updated_at: nextTimestamp(version) }));
    if (version) changes.eq('updated_at', version);
    else changes.is('updated_at', null);
    const result = await changes.select(INSPECTION_COLUMNS).maybeSingle().retry(false);
    checkDatabaseError(result, 'update');
    if (result.data) return { inspection: result.data };

    const current = await ownInspection(db.from('inspections').select(INSPECTION_COLUMNS)).maybeSingle().retry(false);
    checkDatabaseError(current, 'update');
    if (!current.data) throw new ApiError(404, 'INSPECTION_NOT_FOUND', 'Inspecția nu a fost găsită sau nu poate fi modificată de acest cont.');
    if (Object.entries(values).every(([field, value]) => current.data[field] === value)) {
      return { inspection: current.data };
    }
    if (current.data.updated_at === version) {
      throw new ApiError(403, 'DATA_ACCESS_DENIED', 'Contul nu poate modifica această inspecție.');
    }
    throw new ApiError(409, 'INSPECTION_MODIFIED', 'Inspecția a fost modificată. Revino la istoric și deschide din nou inspecția.');
  }

  return { create, list, latestCondition, update };
}

module.exports = { createInspectionService };
