const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createRentFixture } = require('../test-support/rent-fixture');

test('repair reporting is atomic with inspection registration and tracking stays available', async t => {
  const f = await createRentFixture();
  const server = f.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await f.close(); });
  const root = `http://127.0.0.1:${server.address().port}/api/properties`;
  const otherProperty = randomUUID();
  await f.as('owner', `insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type)
    values ($1,'Other','Address','127','54975',46,23,'Apartament')`, [otherProperty]);
  const valid = { title: ' Infiltrație ', description: ' Apă la fereastră. ', priority: 'high', estimated_cost: '123456789012345.67' };
  const findings = { inspection_date: f.asOfDate, technical_condition: 'poor' };
  const insertRepair = `insert into public.repairs (id,property_id,inspection_id,title,description,status,priority)
    values ($1,$2,$3,'Test','Description','resolved','low')`;

  function request({ actor = 'inspector', method = 'GET', propertyId = f.propertyId, path = 'repairs', repairId, body, key, version, suffix = '' } = {}) {
    return fetch(`${root}/${propertyId}/${path}${repairId ? `/${repairId}` : ''}${suffix}`, {
      method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), 'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}), ...(version ? { 'If-Match': `"${version}"` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const create = (repair = valid, options = {}) => request({
    method: 'POST', path: 'inspections', body: { ...findings, repair }, key: randomUUID(), ...options,
  });
  const update = (record, body, options = {}) => request({ actor: 'admin', method: 'PATCH', repairId: record.id, version: record.version, body, ...options });
  async function mapNeedsRepairs(actor = 'inspector') {
    const response = await fetch(`${root}/map`, { headers: { Authorization: `Bearer ${actor}` } });
    assert.equal(response.status, 200);
    const { locations } = await response.json();
    return locations.find(location => location.county_code === '12').needs_repairs;
  }

  async function mapSummary(actor = 'inspector') {
    const response = await request({ actor, path: 'map-summary' });
    assert.equal(response.status, 200);
    return response.json();
  }

  const empty = await (await request()).json();
  assert.deepEqual(empty.counts, { pending: 0, in_progress: 0, resolved: 0, unknown: 0 });
  assert.equal(await mapNeedsRepairs(), false);
  assert.deepEqual(await mapSummary(), {
    property: { name: 'Apartament Central', address: 'Strada Exemplu 10', property_type: 'Apartament', surface_area: '84.25' },
    latestOpenRepair: null, condition: 'uninspected', lastInspectionDate: null,
  });
  assert.equal((await request({ path: 'map-summary', propertyId: randomUUID() })).status, 404);
  for (const actor of [null, 'temporary', 'disabled']) {
    assert.equal((await request({ actor })).status, actor ? 403 : 401);
    assert.equal((await create(valid, { actor })).status, actor ? 403 : 401);
  }
  assert.equal((await create(valid, { actor: 'admin' })).status, 403);
  assert.equal((await request({ method: 'POST', body: valid, key: randomUUID() })).status, 404);
  assert.equal((await create({ ...valid, status: 'resolved' })).status, 400);
  assert.equal((await create({ ...valid, inspection_id: randomUUID() })).status, 400);
  assert.equal((await create({ ...valid, priority: 'invalid' })).status, 400);
  assert.equal((await create({ ...valid, estimated_cost: '-1' })).status, 400);
  assert.equal((await create({ ...valid, title: '   ' })).status, 400);
  assert.equal((await create(valid, { propertyId: randomUUID() })).status, 404);
  assert.deepEqual((await f.as('owner', 'select id from public.inspections')).rows, []);

  const standaloneKey = randomUUID();
  assert.equal((await create(null, { key: standaloneKey })).status, 201);
  assert.equal((await create(valid, { key: standaloneKey })).status, 409);

  // A database error on repair insertion rolls back the newly inserted inspection.
  const duplicateRepairKey = randomUUID();
  await f.as('owner', insertRepair, [duplicateRepairKey, f.propertyId, standaloneKey]);
  assert.equal((await create(valid, { key: duplicateRepairKey })).status, 409);
  assert.deepEqual((await f.as('owner', 'select id from public.inspections')).rows, [{ id: standaloneKey }]);
  await f.as('owner', 'delete from public.repairs where id = $1', [duplicateRepairKey]);

  const key = randomUUID();
  f.control.afterCommitFailure = true;
  assert.equal((await create(valid, { key })).status, 503);
  const retried = await create(valid, { key });
  assert.equal(retried.status, 201);
  const { repair, inspection } = await retried.json();
  assert.equal(repair.id, key);
  assert.equal(repair.title, 'Infiltrație');
  assert.equal(inspection.inspector_id, f.actors.inspector);
  assert.equal(repair.inspection_id, inspection.id);
  assert.equal(repair.inspection_date, f.asOfDate);
  assert.equal(repair.estimated_cost, valid.estimated_cost);
  assert.equal(repair.status, 'pending');
  assert.equal(repair.resolved_at, null);
  assert.equal((await create({ ...valid, estimated_cost: '1' }, { key })).status, 409);
  assert.equal((await create(null, { key })).status, 409);
  assert.equal((await create(valid, { propertyId: otherProperty, key })).status, 409);
  assert.equal((await request({ path: `inspections/${inspection.id}`, method: 'PATCH',
    body: { repair: valid }, version: inspection.updated_at })).status, 400);
  assert.equal((await f.as('owner', 'select id from public.repairs')).rows.length, 1);
  assert.equal((await f.as('owner', 'select id from public.inspections')).rows.length, 2);
  assert.equal(await mapNeedsRepairs(), true);
  assert.equal(await mapNeedsRepairs('admin'), true);

  assert.equal((await update(repair, { status: 'in_progress' }, { actor: 'inspector' })).status, 403);
  assert.equal((await update(repair, { status: 'resolved', title: 'new title' })).status, 400);
  assert.equal((await update(repair, { status: 'resolved' }, { propertyId: otherProperty })).status, 404);
  assert.equal((await update(repair, { status: 'resolved' }, { version: null })).status, 400);
  const progress = await update(repair, { status: 'in_progress' });
  assert.equal(progress.status, 200);
  const inProgress = (await progress.json()).repair;
  assert.equal(inProgress.status, 'in_progress');
  assert.equal(await mapNeedsRepairs(), true);
  assert.notEqual(inProgress.version, repair.version);
  assert.equal((await update(repair, { status: 'resolved' })).status, 409);

  f.control.afterCommitFailure = true;
  const resolution = { status: 'resolved', actual_cost: '876.50' };
  assert.equal((await update(inProgress, resolution)).status, 503);
  const resolvedResponse = await update(inProgress, resolution);
  assert.equal(resolvedResponse.status, 200);
  const resolved = (await resolvedResponse.json()).repair;
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.actual_cost, '876.50');
  assert.ok(resolved.resolved_at);
  assert.equal(await mapNeedsRepairs(), false);
  assert.equal((await mapSummary()).latestOpenRepair, null);
  assert.equal((await update(inProgress, { status: 'pending' })).status, 409);
  const reopened = (await (await update(resolved, { status: 'pending', actual_cost: null })).json()).repair;
  assert.equal(reopened.resolved_at, null);
  assert.equal(reopened.actual_cost, null);
  assert.equal((await (await create(valid, { key })).json()).repair.status, 'pending');
  assert.equal(await mapNeedsRepairs(), true);

  for (const actor of ['admin', 'inspector']) {
    const data = await (await request({ actor })).json();
    assert.deepEqual(data.counts, { pending: 1, in_progress: 0, resolved: 0, unknown: 0 });
    await assert.rejects(f.as(actor, 'update public.repairs set status = $1 where id = $2', ['resolved', key]), { code: '42501' });
    await assert.rejects(f.as(actor, 'delete from public.repairs where id = $1', [key]), { code: '42501' });
  }
  await assert.rejects(f.as('inspector', 'select public.report_property_repair($1,$2,$3,$4,$5,$6,$7)',
    [f.propertyId, randomUUID(), inspection.id, 'Test', 'Description', 'low', null]), { code: '42883' });
  await assert.rejects(f.as('admin', "select public.register_property_inspection($1,$2,$3,'poor',null,null)",
    [f.propertyId, randomUUID(), f.asOfDate]), { code: '42501' });
  await assert.rejects(f.as('inspector', insertRepair, [randomUUID(), f.propertyId, inspection.id]), { code: '42501' });
  await assert.rejects(f.as('owner', insertRepair, [randomUUID(), f.propertyId, null]), { code: '23502' });
  await assert.rejects(f.as('owner', insertRepair, [randomUUID(), otherProperty, inspection.id]), { code: '23503' });
  await assert.rejects(f.as('owner', 'update public.repairs set inspection_id = null where id = $1', [key]), { code: '23502' });
  await assert.rejects(f.as('inspector', 'select public.update_property_repair($1,$2,$3,$4,null,false)', [f.propertyId, key, reopened.version, 'resolved']), { code: '42501' });
  await assert.rejects(f.as('anon', 'select public.property_repairs($1,0)', [f.propertyId]), { code: '42501' });
  await assert.rejects(f.as('disabled', 'select public.property_repairs($1,0)', [f.propertyId]), { code: '42501' });

  await f.as('owner', `insert into public.repairs (id,property_id,inspection_id,title,description,status,priority)
    select gen_random_uuid(),$1,$2,'Completed repair','Test','resolved','low' from generate_series(1,21)`,
  [f.propertyId, inspection.id]);
  const first = await (await request()).json();
  assert.equal(first.repairs.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(first.counts.resolved, 21);
  const second = await (await request({ suffix: '?page=2' })).json();
  assert.equal(second.repairs.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.repairs, ...second.repairs].map(row => row.id)).size, 22);

  await f.as('owner', `insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition)
    select gen_random_uuid(),$1,$2,$3,'good' from generate_series(1,21)`, [f.propertyId, f.actors.inspector, await f.shiftDate(1)]);
  for (const actor of ['admin', 'inspector']) {
    const summary = await mapSummary(actor);
    assert.equal(summary.condition, 'poor');
    assert.equal(summary.lastInspectionDate, f.asOfDate);
    assert.deepEqual(summary.latestOpenRepair, {
      title: 'Infiltrație', status: 'pending', priority: 'high', created_at: repair.created_at,
    });
  }
});
