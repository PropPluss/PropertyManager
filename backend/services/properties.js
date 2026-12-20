const { randomUUID } = require('node:crypto');
const { ApiError, unauthorized } = require('../lib/errors');
const { isUuid, isCalendarDate, readTimestampVersion, nextTimestamp } = require('../lib/validation');

// Text casts preserve PostgreSQL numeric precision through JSON and form editing.
const PROPERTY_COLUMNS = 'id,name,address,county_code,uat_code,latitude,longitude,property_type,surface_area::text,construction_year,purchase_date,purchase_price::text,description,created_at,updated_at';
const REQUIRED_TEXT = ['name', 'address', 'county_code', 'uat_code', 'property_type'];
const EDITABLE_FIELDS = [...REQUIRED_TEXT, 'latitude', 'longitude', 'surface_area', 'construction_year', 'purchase_date', 'purchase_price', 'description'];
const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function databaseResult({ data, error, count, status }, mutation = false) {
  if (!error) return { data, count };
  if (status === 401) throw unauthorized();
  if (error.code === '42501' || status === 403) {
    throw new ApiError(403, 'DATA_ACCESS_DENIED', 'Contul nu are acces la aceste date. Contactează administratorul.');
  }
  if (error.code === '23503') {
    throw new ApiError(409, 'PROPERTY_HAS_HISTORY', 'Proprietatea are înregistrări asociate și nu poate fi ștearsă.');
  }
  if (['23514', '23502', '22001', '22003', '22007', '22P02'].includes(error.code)) {
    throw new ApiError(400, 'INVALID_PROPERTY', 'Datele proprietății nu respectă cerințele bazei de date. Verifică valorile introduse.');
  }
  if (error.code === '23505') {
    throw new ApiError(409, 'PROPERTY_CONFLICT', 'Există deja o înregistrare cu acești identificatori.');
  }
  throw new ApiError(503, 'PROPERTY_SERVICE_UNAVAILABLE', mutation
    ? 'Salvarea nu a putut fi confirmată. Reîncarcă proprietățile înainte de a încerca din nou.'
    : 'Proprietățile nu pot fi încărcate momentan. Încearcă din nou.');
}

function validateProperty(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(field => !EDITABLE_FIELDS.includes(field)) || Object.keys(body).length === 0) {
    throw new ApiError(400, 'INVALID_PROPERTY', 'Câmpurile proprietății nu sunt valide.');
  }
  const values = {};
  const fields = {};
  for (const field of EDITABLE_FIELDS) {
    if (!Object.hasOwn(body, field)) {
      if (!partial && (REQUIRED_TEXT.includes(field) || ['latitude', 'longitude'].includes(field))) {
        fields[field] = 'Câmp obligatoriu.';
      }
      continue;
    }
    const raw = body[field];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (REQUIRED_TEXT.includes(field)) {
      if (typeof value !== 'string' || !value) fields[field] = 'Introdu o valoare text.';
      else values[field] = value;
      continue;
    }
    if (['latitude', 'longitude'].includes(field)) {
      const number = Number(value);
      const limit = field === 'latitude' ? 90 : 180;
      if (!['string', 'number'].includes(typeof value) || !NUMBER_PATTERN.test(String(value))
        || !Number.isFinite(number) || Math.abs(number) > limit) {
        fields[field] = `Introdu un număr între ${-limit} și ${limit}.`;
      } else values[field] = number;
      continue;
    }
    if (value === '' || value === null) {
      values[field] = null;
      continue;
    }
    if (['surface_area', 'purchase_price'].includes(field)) {
      const decimal = String(value);
      const isZero = /^[+-]?0*(?:\.0*)?$/.test(decimal);
      if (!['string', 'number'].includes(typeof value) || !DECIMAL_PATTERN.test(decimal)
        || (decimal.startsWith('-') && !isZero) || (field === 'surface_area' && isZero)) {
        fields[field] = field === 'surface_area' ? 'Introdu o suprafață mai mare decât zero.' : 'Introdu un preț nenegativ.';
      } else values[field] = decimal;
    } else if (field === 'construction_year') {
      const year = Number(value);
      if (!['string', 'number'].includes(typeof value) || !NUMBER_PATTERN.test(String(value))
        || !Number.isInteger(year) || year < 1 || year > 2147483647) {
        fields[field] = 'Introdu un an întreg pozitiv.';
      } else values[field] = year;
    } else if (field === 'purchase_date') {
      if (!isCalendarDate(value)) {
        fields[field] = 'Introdu o dată calendaristică validă.';
      } else values[field] = value;
    } else if (field === 'description') {
      if (typeof value !== 'string') fields[field] = 'Introdu o descriere text.';
      else values[field] = value;
    }
  }
  if (Object.keys(fields).length) {
    throw new ApiError(400, 'INVALID_PROPERTY', 'Verifică datele marcate în formular.', fields);
  }
  return values;
}

function validateId(id) {
  if (!isUuid(id)) throw new ApiError(400, 'INVALID_PROPERTY_ID', 'Identificatorul proprietății nu este valid.');
}

function parseVersion(header) {
  const version = readTimestampVersion(header);
  if (!version) {
    throw new ApiError(400, 'PROPERTY_VERSION_REQUIRED', 'Reîncarcă proprietatea înainte de a o modifica.');
  }
  return version;
}

function portfolioFilters(input) {
  const allowed = { q: 200, county_code: 64, uat_code: 64, property_type: 256, sort: 32 };
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(field => !Object.hasOwn(allowed, field))) {
    throw new ApiError(400, 'INVALID_FILTERS', 'Filtrele proprietăților nu sunt valide.');
  }
  const filters = {};
  for (const [field, limit] of Object.entries(allowed)) {
    const value = input[field] ?? '';
    if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
      throw new ApiError(400, 'INVALID_FILTERS', 'Verifică filtrele proprietăților.', { [field]: 'Valoare de filtrare nevalidă.' });
    }
    filters[field] = value.trim();
    if (['county_code','uat_code'].includes(field) && /^\d+$/.test(filters[field])) {
      filters[field] = filters[field].replace(/^0+(?=\d)/, '');
    }
  }
  filters.sort ||= 'created_desc';
  if (!['created_desc','name_asc'].includes(filters.sort) || (filters.uat_code && !filters.county_code)) {
    throw new ApiError(400, 'INVALID_FILTERS', 'Alege un județ pentru UAT și o ordine de sortare validă.');
  }
  return filters;
}

function createPropertyService({ createDataClient, deletionEnabled = false }) {
  function client(auth) {
    if (!createDataClient) throw new ApiError(503, 'PROPERTY_SERVICE_UNAVAILABLE', 'Accesul la proprietăți nu este configurat.');
    return createDataClient(auth.accessToken);
  }

  async function read(db, id) {
    const { data } = databaseResult(await db.from('properties').select(PROPERTY_COLUMNS).eq('id', id).maybeSingle().retry(false));
    if (!data) throw new ApiError(404, 'PROPERTY_NOT_FOUND', 'Proprietatea nu a fost găsită.');
    return data;
  }

  async function list(auth, page = 1, input = {}) {
    if (!['string','number'].includes(typeof page) || !/^[1-9]\d{0,5}$/.test(String(page))) throw new ApiError(400, 'INVALID_PAGE', 'Pagina nu este validă.');
    const filters = portfolioFilters(input);
    const db = client(auth);
    const result = await db.rpc('property_portfolio', { p_page: Number(page), p_filters: filters }).retry(false);
    if (!['PGRST202','42883'].includes(result.error?.code)) {
      const { data } = databaseResult(result);
      if (!data || !Array.isArray(data.properties) || !Number.isSafeInteger(data.total) || !data.summary) {
        throw new ApiError(503, 'PROPERTY_SERVICE_UNAVAILABLE', 'Portofoliul nu poate fi încărcat momentan.');
      }
      if (auth.role !== 'admin') {
        for (const property of data.properties) delete property.currentRent;
        for (const field of ['currentRentTotals','propertiesWithCurrentRent','propertiesWithoutCurrentRent']) delete data.summary[field];
      }
      return data;
    }
    // Keep the existing basic list usable until the dashboard SQL is installed.
    if (filters.q || filters.county_code || filters.uat_code || filters.property_type || filters.sort !== 'created_desc') {
      throw new ApiError(503, 'DASHBOARD_NOT_CONFIGURED', 'Filtrarea portofoliului nu este încă disponibilă. Contactează administratorul.');
    }
    const start = (Number(page) - 1) * 20;
    const { data } = databaseResult(await db.from('properties').select(PROPERTY_COLUMNS)
      .order('created_at', { ascending: false }).order('id').range(start, start + 20).retry(false));
    return { properties: data.slice(0, 20), page: Number(page), hasMore: data.length > 20, portfolioAvailable: false };
  }

  async function listMapLocations(auth) {
    const db = client(auth);
    const locations = [];
    let after = null;
    let repairMarkersAvailable = true;
    for (;;) {
      let result;
      if (repairMarkersAvailable) {
        result = await db.rpc('property_map_locations', { p_after: after }).retry(false);
        if (after === null && ['PGRST202', '42883'].includes(result.error?.code)) repairMarkersAvailable = false;
      }
      if (!repairMarkersAvailable) {
        const query = db.from('properties').select('id,county_code,uat_code,latitude,longitude').order('id').limit(500);
        if (after) query.gt('id', after);
        result = await query.retry(false);
      }
      const { data } = databaseResult(result);
      if (data.length === 0) return { locations };

      after = data.at(-1).id;
      for (const { county_code, uat_code, latitude, longitude, needs_repairs } of data) {
        locations.push({ county_code, uat_code, latitude, longitude, needs_repairs });
      }
    }
  }

  async function get(auth, id) {
    validateId(id);
    return { property: await read(client(auth), id) };
  }

  async function create(auth, body) {
    const values = validateProperty(body);
    const now = new Date().toISOString();
    const { data } = databaseResult(await client(auth).from('properties').insert({
      ...values, id: randomUUID(), created_at: now, updated_at: now,
    }).select(PROPERTY_COLUMNS).single().retry(false), true);
    return { property: data };
  }

  async function update(auth, id, body, versionHeader) {
    validateId(id);
    const values = validateProperty(body, true);
    const version = parseVersion(versionHeader);
    const db = client(auth);
    const previous = await read(db, id);
    if (previous.updated_at !== version) throw new ApiError(409, 'PROPERTY_MODIFIED', 'Proprietatea a fost modificată. Reîncarcă datele înainte de a salva.');
    const nextVersion = nextTimestamp(version);
    const { data } = databaseResult(await db.from('properties').update({ ...values, updated_at: nextVersion })
      .eq('id', id).eq('updated_at', version).select(PROPERTY_COLUMNS).maybeSingle().retry(false), true);
    if (!data) {
      await read(db, id);
      throw new ApiError(409, 'PROPERTY_MODIFIED', 'Proprietatea a fost modificată. Reîncarcă datele înainte de a salva.');
    }
    return { property: data };
  }

  async function remove(auth, id, versionHeader) {
    validateId(id);
    const version = parseVersion(versionHeader);
    const db = client(auth);
    const previous = await read(db, id);
    if (previous.updated_at !== version) throw new ApiError(409, 'PROPERTY_MODIFIED', 'Proprietatea a fost modificată. Reîncarcă datele înainte de ștergere.');
    const related = await Promise.all(['inspections', 'repairs', 'rents'].map(table =>
      db.from(table).select('id', { count: 'exact', head: true }).eq('property_id', id).retry(false)));
    for (const result of related) {
      const { count } = databaseResult(result);
      if (count === null || count === undefined) throw new ApiError(503, 'HISTORY_CHECK_UNAVAILABLE', 'Istoricul proprietății nu poate fi verificat momentan.');
      if (count > 0) throw new ApiError(409, 'PROPERTY_HAS_HISTORY', 'Proprietatea are inspecții, reparații sau chirii asociate și nu poate fi ștearsă.');
    }
    if (!deletionEnabled) {
      throw new ApiError(503, 'PROPERTY_DELETION_UNAVAILABLE', 'Ștergerea proprietăților nu este disponibilă momentan. Contactează administratorul.');
    }
    const { data } = databaseResult(await db.from('properties').delete().eq('id', id)
      .eq('updated_at', version).select('id').maybeSingle().retry(false), true);
    if (!data) {
      await read(db, id);
      throw new ApiError(409, 'PROPERTY_MODIFIED', 'Proprietatea a fost modificată. Reîncarcă datele înainte de ștergere.');
    }
  }

  return { list, listMapLocations, get, create, update, remove };
}

module.exports = { createPropertyService, PROPERTY_COLUMNS };
