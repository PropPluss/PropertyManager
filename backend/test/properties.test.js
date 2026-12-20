const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createPropertyFixture } = require('../test-support/property-fixture');

function validProperty(overrides = {}) {
  return {
    name: 'Apartament Central', address: 'Strada Exemplu 10', county_code: '01', uat_code: '00123',
    latitude: 46.07, longitude: 23.58, property_type: 'Apartament', surface_area: '74.25',
    construction_year: 2001, purchase_date: '2024-02-29', purchase_price: '123456789012345.67',
    description: 'Descriere\npe două rânduri.', ...overrides,
  };
}

test('property CRUD and validation use the authenticated data boundary', async t => {
  const state = createPropertyFixture();
  const server = state.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/properties`;
  async function request(suffix = '', { role = 'admin', method = 'GET', body, version } = {}) {
    return fetch(`${baseUrl}${suffix}`, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${role}` } : {}),
        'Content-Type': 'application/json',
        ...(version ? { 'If-Match': `"${version}"` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  let property;

  await t.test('administrator creates a property with exact decimals and leading-zero codes', async () => {
    const response = await request('', { method: 'POST', body: validProperty() });
    assert.equal(response.status, 201);
    property = (await response.json()).property;
    assert.equal(property.purchase_price, '123456789012345.67');
    assert.equal(property.surface_area, '74.25');
    assert.equal(property.county_code, '01');
    assert.equal(property.uat_code, '00123');
    assert.ok(property.id);
    assert.ok(property.updated_at);
    assert.equal(state.requests.at(-1).token, 'Bearer admin-token');
    assert.ok(state.requests.at(-1).select.includes('purchase_price::text'));
  });

  await t.test('both roles can list/read details and request tokens stay isolated', async () => {
    const responses = await Promise.all(['admin', 'inspector'].map(role => request('', { role })));
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.equal((await response.json()).properties[0].id, property.id);
    }
    const detail = await request(`/${property.id}`, { role: 'inspector' });
    assert.equal(detail.status, 200);
    assert.equal(detail.headers.get('ETag'), `"${property.updated_at}"`);
    assert.ok(state.requests.some(request => request.token === 'Bearer inspector-token'));
    assert.equal(detail.headers.get('Cache-Control'), 'no-store');
  });

  await t.test('inspector cannot create, edit, or delete; temporary sessions cannot read', async () => {
    const before = state.requests.length;
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      const response = await request(method === 'POST' ? '' : `/${property.id}`, { role: 'inspector', method, body: validProperty(), version: property.updated_at });
      assert.equal(response.status, 403);
    }
    assert.equal((await request('', { role: 'temporary' })).status, 403);
    assert.equal((await request('', { role: null })).status, 401);
    assert.equal(state.requests.length, before);
  });

  const invalidCases = [
    ['empty name', { name: '   ' }, 'name'],
    ['numeric administrative code', { county_code: 1 }, 'county_code'],
    ['latitude out of range', { latitude: 91 }, 'latitude'],
    ['missing longitude', { longitude: null }, 'longitude'],
    ['boolean coordinate', { longitude: true }, 'longitude'],
    ['zero surface', { surface_area: '0.00' }, 'surface_area'],
    ['negative price', { purchase_price: '-0.01' }, 'purchase_price'],
    ['fractional year', { construction_year: 2001.5 }, 'construction_year'],
    ['invalid leap day', { purchase_date: '2023-02-29' }, 'purchase_date'],
    ['year zero', { purchase_date: '0000-01-01' }, 'purchase_date'],
    ['nontext description', { description: {} }, 'description'],
  ];
  for (const [name, override, field] of invalidCases) {
    await t.test(`rejects ${name} with field feedback`, async () => {
      const response = await request('', { method: 'POST', body: validProperty(override) });
      assert.equal(response.status, 400);
      assert.ok((await response.json()).error.fields[field]);
    });
  }

  await t.test('unknown/system fields and empty PATCH are rejected', async () => {
    for (const field of ['id', 'updated_at', 'created_at', 'role']) {
      assert.equal((await request('', { method: 'POST', body: validProperty({ [field]: 'injected' }) })).status, 400);
    }
    assert.equal((await request(`/${property.id}`, { method: 'PATCH', body: {}, version: property.updated_at })).status, 400);
  });

  await t.test('optional fields become null while zero purchase price is retained', async () => {
    const response = await request('', { method: 'POST', body: validProperty({
      surface_area: '', construction_year: '', purchase_date: '', purchase_price: '0.00', description: null,
    }) });
    const { property: saved } = await response.json();
    assert.equal(response.status, 201);
    assert.equal(saved.surface_area, null);
    assert.equal(saved.construction_year, null);
    assert.equal(saved.purchase_date, null);
    assert.equal(saved.description, null);
    assert.equal(saved.purchase_price, '0.00');
  });

  await t.test('PATCH preserves omitted values and advances version', async () => {
    const response = await request(`/${property.id}`, { method: 'PATCH', body: { name: 'Denumire actualizată' }, version: property.updated_at });
    assert.equal(response.status, 200);
    const saved = (await response.json()).property;
    assert.equal(saved.address, property.address);
    assert.equal(saved.name, 'Denumire actualizată');
    assert.notEqual(saved.updated_at, property.updated_at);
    property = saved;
  });

  await t.test('stale versions and missing version are rejected', async () => {
    assert.equal((await request(`/${property.id}`, { method: 'PATCH', body: { name: 'Stale' }, version: '2020-01-01T00:00:00' })).status, 409);
    assert.equal((await request(`/${property.id}`, { method: 'PATCH', body: { name: 'No version' } })).status, 400);
  });

  await t.test('a concurrent edit is not overwritten', async () => {
    state.control.beforeMutation = ({ id }) => {
      state.rows.set(id, { ...state.rows.get(id), name: 'Concurrent edit', updated_at: '2099-01-01T00:00:00' });
    };
    const response = await request(`/${property.id}`, { method: 'PATCH', body: { name: 'Overwrite attempt' }, version: property.updated_at });
    assert.equal(response.status, 409);
    assert.equal(state.rows.get(property.id).name, 'Concurrent edit');
    property = state.rows.get(property.id);
  });

  for (const table of ['inspections', 'repairs', 'rents']) {
    await t.test(`${table} history blocks deletion`, async () => {
      state.history[table].push({ id: randomUUID(), property_id: property.id });
      const response = await request(`/${property.id}`, { method: 'DELETE', version: property.updated_at });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error.code, 'PROPERTY_HAS_HISTORY');
      assert.equal(state.rows.has(property.id), true);
      state.history[table].length = 0;
    });
  }

  await t.test('a relation inserted after the history check is rejected by FK and the property survives', async () => {
    state.control.beforeMutation = () => state.history.inspections.push({ id: randomUUID(), property_id: property.id });
    const response = await request(`/${property.id}`, { method: 'DELETE', version: property.updated_at });
    assert.equal(response.status, 409);
    assert.equal(state.rows.has(property.id), true);
    state.history.inspections.length = 0;
  });

  await t.test('eligible property deletion succeeds and missing records return 404', async () => {
    assert.equal((await request(`/${property.id}`, { method: 'DELETE', version: property.updated_at })).status, 204);
    assert.equal((await request(`/${property.id}`)).status, 404);
    assert.equal((await request('/not-a-uuid')).status, 400);
  });

  await t.test('pagination is bounded and stable', async () => {
    state.rows.clear();
    for (let index = 0; index < 23; index++) {
      const id = randomUUID();
      state.rows.set(id, { ...validProperty(), id, created_at: '2026-01-01T00:00:00', updated_at: '2026-01-01T00:00:00' });
    }
    const first = await (await request('?page=1')).json();
    const second = await (await request('?page=2')).json();
    assert.equal(first.properties.length, 20);
    assert.equal(first.hasMore, true);
    assert.equal(second.properties.length, 3);
    assert.equal(second.hasMore, false);
    assert.equal(new Set([...first.properties, ...second.properties].map(row => row.id)).size, 23);
    assert.equal((await request('?page=0')).status, 400);
  });

  await t.test('database denial and outage map to safe API errors', async () => {
    state.control.error = { code: 'PGRST301', message: 'expired JWT', status: 401 };
    assert.equal((await request()).status, 401);
    state.control.error = { code: '42501', message: 'private database error' };
    assert.equal((await request()).status, 403);
    state.control.error = { code: 'upstream_failure', message: 'private database error', status: 503 };
    const response = await request();
    assert.equal(response.status, 503);
    assert.ok(!(await response.text()).includes('private database error'));
  });

  await t.test('map locations span database batches and expose only location fields to authorized roles', async () => {
    state.rows.clear();
    const expected = [];
    for (let index = 0; index < 501; index++) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const location = { county_code: '127', uat_code: '54975', latitude: 46 + index / 1000, longitude: 23.58 };
      state.rows.set(id, { ...validProperty(location), id });
      expected.push(location);
    }

    const firstRequest = state.requests.length;
    for (const role of ['admin', 'inspector']) {
      const response = await request('/map', { role });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await response.json(), { locations: expected });
    }
    assert.equal((await request('/map', { role: 'temporary' })).status, 403);
    assert.equal((await request('/map', { role: null })).status, 401);
    assert.deepEqual(state.requests.slice(firstRequest).map(row => row.token), [
      'Bearer admin-token', 'Bearer admin-token', 'Bearer admin-token', 'Bearer admin-token',
      'Bearer inspector-token', 'Bearer inspector-token', 'Bearer inspector-token', 'Bearer inspector-token',
    ]);
  });
});

test('property deletion remains unavailable until referential protection is verified', async () => {
  const { propertyService, rows } = createPropertyFixture({ deletionEnabled: false });
  const id = randomUUID();
  rows.set(id, { ...validProperty(), id, updated_at: '2026-01-01T00:00:00' });
  await assert.rejects(() => propertyService.remove({ accessToken: 'admin-token' }, id, '"2026-01-01T00:00:00"'), error => error.code === 'PROPERTY_DELETION_UNAVAILABLE');
  assert.equal(rows.has(id), true);
});
