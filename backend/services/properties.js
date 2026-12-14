const { randomUUID } = require('node:crypto');
const { ApiError, unauthorized } = require('../lib/errors');

// Text casts preserve PostgreSQL numeric precision through JSON and form editing.
const PROPERTY_COLUMNS = 'id,name,address,county_code,uat_code,latitude,longitude,property_type,surface_area::text,construction_year,purchase_date,purchase_price::text,description,created_at,updated_at';
const REQUIRED_TEXT = ['name', 'address', 'county_code', 'uat_code', 'property_type'];
const EDITABLE_FIELDS = [...REQUIRED_TEXT, 'latitude', 'longitude', 'surface_area', 'construction_year', 'purchase_date', 'purchase_price', 'description'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
      const date = typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : new Date(NaN);
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')
        || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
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
  if (!UUID_PATTERN.test(id)) throw new ApiError(400, 'INVALID_PROPERTY_ID', 'Identificatorul proprietății nu este valid.');
}

function parseVersion(header) {
  const match = /^"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?)"$/.exec(header || '');
  if (!match || !Number.isFinite(Date.parse(match[1]))) {
    throw new ApiError(400, 'PROPERTY_VERSION_REQUIRED', 'Reîncarcă proprietatea înainte de a o modifica.');
  }
  return match[1];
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

  async function list(auth, page = 1) {
    if (!/^[1-9]\d{0,5}$/.test(String(page))) throw new ApiError(400, 'INVALID_PAGE', 'Pagina nu este validă.');
    const start = (Number(page) - 1) * 20;
    const { data } = databaseResult(await client(auth).from('properties').select(PROPERTY_COLUMNS)
      .order('created_at', { ascending: false }).order('id').range(start, start + 20).retry(false));
    return { properties: data.slice(0, 20), page: Number(page), hasMore: data.length > 20 };
  }

  async function listMapLocations(auth) {
    const db = client(auth);
    const locations = [];
    let after;
    for (;;) {
      const query = db.from('properties').select('id,county_code,uat_code,latitude,longitude').order('id').limit(500);
      if (after) query.gt('id', after);
      const { data } = databaseResult(await query.retry(false));
      if (data.length === 0) return { locations };

      after = data.at(-1).id;
      for (const { county_code, uat_code, latitude, longitude } of data) {
        locations.push({ county_code, uat_code, latitude, longitude });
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
    const utcVersion = /(?:Z|[+-]\d{2}:\d{2})$/.test(version) ? version : `${version}Z`;
    const nextVersion = new Date(Math.max(Date.now(), Date.parse(utcVersion) + 1)).toISOString();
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
