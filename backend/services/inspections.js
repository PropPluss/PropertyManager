const { randomUUID } = require('node:crypto');
const { ApiError, unauthorized } = require('../lib/errors');
const { isUuid, isCalendarDate, readTimestampVersion, nextTimestamp } = require('../lib/validation');

const INSPECTION_COLUMNS = 'id,property_id,inspector_id,inspection_date,technical_condition,observations,created_at,updated_at';
const EDITABLE_FIELDS = ['technical_condition', 'observations'];
const CREATE_FIELDS = ['inspection_date', ...EDITABLE_FIELDS];
const TECHNICAL_CONDITIONS = ['good', 'fair', 'poor'];
const PAGE_SIZE = 20;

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
  if (operation === 'create' && error.code === '23503') throw propertyNotFound();
  if (operation !== 'list' && ['23514', '23502', '22001', '22007', '22P02'].includes(error.code)) {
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
    const values = validateInspection(body);
    const db = client(auth, 'create');
    const now = new Date().toISOString();
    const record = {
      ...values,
      id: requestId?.toLowerCase() || randomUUID(),
      property_id: propertyId.toLowerCase(),
      inspector_id: auth.userId,
      created_at: now,
      updated_at: now,
    };
    const result = await db.from('inspections').insert(record).select(INSPECTION_COLUMNS).single().retry(false);
    if (requestId && result.error?.code === '23505') {
      const previous = await db.from('inspections').select(INSPECTION_COLUMNS)
        .eq('id', record.id).eq('inspector_id', record.inspector_id).maybeSingle().retry(false);
      checkDatabaseError(previous);
      // A retry can follow a successful insert whose response was lost.
      const matchingFields = [...CREATE_FIELDS, 'property_id'];
      if (previous.data && matchingFields.every(field => previous.data[field] === record[field])) {
        return { inspection: previous.data };
      }
      throw new ApiError(409, 'INSPECTION_CONFLICT', 'Cererea este deja asociată unei alte înregistrări. Deschide un formular nou pentru o altă inspecție.');
    }
    checkDatabaseError(result);
    return { inspection: result.data };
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

  return { create, list, update };
}

module.exports = { createInspectionService };
