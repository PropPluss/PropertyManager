const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createPropertyFixture } = require('../test-support/property-fixture');
const { createRentFixture } = require('../test-support/rent-fixture');

const INSPECTOR_ID = '11111111-1111-4111-8111-111111111111';

test('inspection registration binds records to the authenticated inspector and retries a draft safely', async t => {
  const { app, propertyId, actors, as, requests, close } = await createRentFixture();
  const requestId = randomUUID();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await close(); });

  const valid = { inspection_date: '2024-02-29', technical_condition: 'good', observations: '  Verificat.  ' };
  async function submit({ id = propertyId, key = requestId, role = 'inspector', body = valid } = {}) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/properties/${id}/inspections`, {
      method: 'POST',
      headers: {
        ...(role ? { Authorization: `Bearer ${role}` } : {}),
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  }

  for (const [role, status] of [[null, 401], ['admin', 403], ['temporary', 403]]) {
    assert.equal((await submit({ role })).status, status);
  }
  const invalid = await submit({ body: { inspection_date: '2023-02-29', technical_condition: 'unknown', observations: 1 } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(Object.keys((await invalid.json()).error.fields), ['inspection_date', 'technical_condition', 'observations']);
  assert.equal((await submit({ body: { ...valid, inspector_id: randomUUID() } })).status, 400);
  assert.equal((await submit({ id: 'invalid' })).status, 400);
  assert.equal((await submit({ key: 'invalid' })).status, 400);
  assert.equal(requests.length, 0);

  assert.equal((await submit({ id: randomUUID() })).status, 404);
  const responses = await Promise.all([submit(), submit()]);
  for (const response of responses) assert.equal(response.status, 201);
  const [{ inspection }, replay] = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(replay, { inspection });
  assert.equal(inspection.id, requestId);
  assert.equal(inspection.property_id, propertyId);
  assert.equal(inspection.inspector_id, actors.inspector);
  assert.equal(inspection.observations, 'Verificat.');
  assert.ok(requests.every(request => request.actor === 'inspector'));
  assert.equal((await submit({ body: { ...valid, technical_condition: 'poor' } })).status, 409);
  assert.deepEqual((await as('owner', 'select id from public.inspections')).rows, [{ id: requestId }]);

  const optional = await submit({ key: randomUUID(), body: { inspection_date: '2024-03-01', technical_condition: 'fair' } });
  assert.equal(optional.status, 201);
  assert.equal((await optional.json()).inspection.observations, null);
});

test('inspection history stays scoped to the property and only owners can update findings', async t => {
  const { app, rows, history, inspectorNames, control } = createPropertyFixture();
  const propertyId = randomUUID();
  const otherProperty = randomUUID();
  const otherInspector = randomUUID();
  const own = {
    id: randomUUID(), property_id: propertyId, inspector_id: INSPECTOR_ID, inspection_date: '2024-03-01',
    technical_condition: 'Stare anterioară', observations: 'Date vechi', created_at: null, updated_at: null,
  };
  rows.set(propertyId, { id: propertyId });
  rows.set(otherProperty, { id: otherProperty });
  inspectorNames.set(otherInspector, 'Ana Exemplu');
  const others = Array.from({ length: 20 }, (_, index) => ({
    ...own, id: randomUUID(), inspector_id: otherInspector, technical_condition: 'good',
    inspection_date: `2024-02-${String(index + 1).padStart(2, '0')}`,
  }));
  const other = { ...others[0], id: randomUUID(), property_id: otherProperty };
  history.inspections.push(...others, own, other);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/properties`;
  const url = `${baseUrl}/${propertyId}/inspections`;
  const list = (role, urlSuffix = '') => fetch(url + urlSuffix, { headers: { Authorization: `Bearer ${role}` } });
  function update(record, body, { role = 'inspector', version = '"unversioned"', property = propertyId } = {}) {
    return fetch(`${baseUrl}/${property}/inspections/${record.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${role}`, 'Content-Type': 'application/json', 'If-Match': version },
      body: JSON.stringify(body),
    });
  }

  const first = await (await list('inspector')).json();
  assert.equal(first.page, 1);
  assert.equal(first.hasMore, true);
  assert.equal(first.inspections.length, 20);
  assert.equal(first.inspections[0].id, own.id);
  assert.equal(first.inspections[0].canEdit, true);
  assert.equal(first.inspections[1].inspector_name, 'Ana Exemplu');
  assert.equal(first.inspections[1].canEdit, false);
  assert.ok(first.inspections.every(inspection => inspection.id !== other.id));
  const second = await (await list('inspector', '?page=2')).json();
  assert.equal(second.hasMore, false);
  assert.deepEqual(second.inspections.map(({ id }) => id), [others[0].id]);
  const adminHistory = await (await list('admin')).json();
  assert.ok(adminHistory.inspections.every(inspection => !inspection.canEdit));
  assert.equal((await list('temporary')).status, 403);
  assert.equal((await list('inspector', '?page=0')).status, 400);
  assert.equal((await fetch(`${baseUrl}/${randomUUID()}/inspections`, { headers: { Authorization: 'Bearer inspector' } })).status, 404);

  assert.equal((await update(others[0], { observations: 'Altă inspecție' })).status, 404);
  assert.equal((await update(own, { observations: 'Altă proprietate' }, { property: otherProperty })).status, 404);
  assert.equal((await update(own, { observations: 'Administrator' }, { role: 'admin' })).status, 403);
  assert.equal((await update(own, { inspection_date: '2024-03-02' })).status, 400);
  assert.equal((await update(own, { technical_condition: 'unknown' })).status, 400);
  assert.equal((await update(own, { observations: 'Versiune absentă' }, { version: '' })).status, 400);

  const edited = await update(own, { observations: '  Actualizat  ' });
  assert.equal(edited.status, 200);
  const { inspection } = await edited.json();
  assert.equal(inspection.observations, 'Actualizat');
  assert.equal(inspection.technical_condition, own.technical_condition);
  assert.equal(inspection.inspection_date, own.inspection_date);
  assert.ok(inspection.updated_at);
  const replay = await update(own, { observations: 'Actualizat' });
  assert.deepEqual(await replay.json(), { inspection });

  const changedAt = '2099-01-01T00:00:00.000Z';
  control.beforeMutation = () => {
    history.inspections[history.inspections.findIndex(row => row.id === own.id)] = {
      ...inspection, technical_condition: 'fair', updated_at: changedAt,
    };
  };
  const stale = await update(own, { technical_condition: 'poor' }, { version: `"${inspection.updated_at}"` });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'INSPECTION_MODIFIED');
  assert.equal(history.inspections.find(row => row.id === own.id).technical_condition, 'fair');

  const cleared = await update(own, { technical_condition: 'poor', observations: '' }, { version: `"${changedAt}"` });
  assert.equal(cleared.status, 200);
  const refreshed = await (await list('inspector')).json();
  assert.equal(refreshed.inspections[0].observations, null);
  assert.equal(refreshed.inspections[0].technical_condition, 'poor');
});
