const { ApiError, unauthorized } = require('../lib/errors');
const { isUuid, isCalendarDate } = require('../lib/validation');

const FIELDS = ['amount', 'currency', 'effective_from'];
const CURRENCIES = ['RON', 'EUR'];
const PAGE_SIZE = 20;

function unavailable(mutation = false) {
  return new ApiError(503, 'RENT_SERVICE_UNAVAILABLE', mutation
    ? 'Salvarea chiriei nu a putut fi confirmată. Reîncearcă aceeași înregistrare sau verifică istoricul.'
    : 'Chiriile nu pot fi încărcate momentan. Încearcă din nou.');
}

function normalizeAmount(value) {
  if (typeof value !== 'string' || value.length > 64 || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  return integer.length <= 30 ? `${integer}.${fraction.padEnd(2, '0')}` : null;
}

function validateRent(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(field => !FIELDS.includes(field))) {
    throw new ApiError(400, 'INVALID_RENT', 'Câmpurile chiriei nu sunt valide.');
  }
  const amount = normalizeAmount(body.amount);
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  const fields = {};
  if (amount === null) fields.amount = 'Introdu o sumă nenegativă, cu cel mult două zecimale și 30 de cifre întregi.';
  if (!CURRENCIES.includes(currency)) fields.currency = 'Alege RON sau EUR.';
  if (!isCalendarDate(body.effective_from)) fields.effective_from = 'Introdu o dată calendaristică validă.';
  if (Object.keys(fields).length) throw new ApiError(400, 'INVALID_RENT', 'Verifică datele marcate în formular.', fields);
  return { amount, currency, effective_from: body.effective_from };
}

function resultOrThrow({ data, error, status }, mutation = false) {
  if (!error) return data;
  if (status === 401) throw unauthorized();
  if (error.code === '42501' || status === 403) {
    throw new ApiError(403, 'DATA_ACCESS_DENIED', 'Contul nu poate accesa sau înregistra chirii.');
  }
  if (['PGRST202', '42883'].includes(error.code)) {
    throw new ApiError(503, 'RENT_MANAGEMENT_NOT_CONFIGURED', 'Gestionarea chiriilor nu este configurată. Contactează administratorul.');
  }
  if (['P0002', '23503'].includes(error.code)) {
    throw new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
  }
  if (error.code === '23505') {
    throw new ApiError(409, 'RENT_CONFLICT', 'Cererea sau data este deja asociată unei alte înregistrări. Verifică istoricul înainte să înregistrezi o altă valoare.');
  }
  if (['22001', '22003', '22007', '22008', '22023', '22P02', '23502', '23514'].includes(error.code)) {
    throw new ApiError(400, 'INVALID_RENT', 'Datele chiriei nu respectă cerințele bazei de date. Verifică valorile introduse.');
  }
  throw unavailable(mutation);
}

function createRentService({ createDataClient }) {
  function client(auth, id) {
    if (!isUuid(id)) throw new ApiError(400, 'INVALID_PROPERTY_ID', 'Identificatorul proprietății nu este valid.');
    if (!createDataClient) {
      throw new ApiError(503, 'RENT_MANAGEMENT_NOT_CONFIGURED', 'Gestionarea chiriilor nu este configurată. Contactează administratorul.');
    }
    return createDataClient(auth.accessToken);
  }

  async function list(auth, propertyId, page = 1) {
    const db = client(auth, propertyId);
    if (!['string', 'number'].includes(typeof page) || !/^[1-9]\d{0,5}$/.test(String(page))) {
      throw new ApiError(400, 'INVALID_PAGE', 'Pagina nu este validă.');
    }
    const data = resultOrThrow(await db.rpc('property_rent_history', {
      p_property_id: propertyId.toLowerCase(), p_offset: (Number(page) - 1) * PAGE_SIZE,
    }).retry(false));
    if (data === null) throw new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
    if (!Array.isArray(data?.rents) || !isCalendarDate(data.asOfDate)) throw unavailable();
    return { rents: data.rents.slice(0, PAGE_SIZE), currentRent: data.currentRent,
      page: Number(page), hasMore: data.rents.length > PAGE_SIZE, asOfDate: data.asOfDate };
  }

  async function create(auth, propertyId, body, requestId) {
    const db = client(auth, propertyId);
    if (!isUuid(requestId)) throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', 'Identificatorul cererii nu este valid. Redeschide formularul.');
    const values = validateRent(body);
    const data = resultOrThrow(await db.rpc('record_property_rent', {
      p_property_id: propertyId.toLowerCase(), p_request_id: requestId.toLowerCase(),
      p_amount: values.amount, p_currency: values.currency, p_effective_from: values.effective_from,
    }).retry(false), true);
    if (!data?.rent || !isCalendarDate(data.asOfDate)) throw unavailable(true);
    return data;
  }

  return { list, create };
}

module.exports = { createRentService };
