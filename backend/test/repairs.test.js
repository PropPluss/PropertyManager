const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createRentFixture } = require('../test-support/rent-fixture');

test('repair reporting and tracking use the authenticated API and PostgreSQL safeguards', async t => {
  const f = await createRentFixture();
  const server = f.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await f.close(); });
  const root = `http://127.0.0.1:${server.address().port}/api/properties`;
  const inspectionId = randomUUID();
  const otherProperty = randomUUID();
  await f.as('owner', `insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type)
    values ($1,'Other','Address','127','54975',46,23,'Apartament')`, [otherProperty]);
  await f.as('owner', 'insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition) values ($1,$2,$3,$4,\'poor\')',
    [inspectionId, f.propertyId, f.actors.inspector, f.asOfDate]);
  const valid = { title: ' Infiltrație ', description: ' Apă la fereastră. ', priority: 'high', inspection_id: inspectionId, estimated_cost: '123456789012345.67' };

  function request({ actor = 'inspector', method = 'GET', propertyId = f.propertyId, repairId, body, key, version, suffix = '' } = {}) {
    return fetch(`${root}/${propertyId}/repairs${repairId ? `/${repairId}` : ''}${suffix}`, {
      method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), 'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}), ...(version ? { 'If-Match': `"${version}"` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const create = (body = valid, options = {}) => request({ method: 'POST', body, key: randomUUID(), ...options });
  const update = (record, body, options = {}) => request({ actor: 'admin', method: 'PATCH', repairId: record.id, version: record.version, body, ...options });

  const empty = await (await request()).json();
  assert.deepEqual(empty.counts, { pending: 0, in_progress: 0, resolved: 0, unknown: 0 });
  for (const actor of [null, 'temporary', 'disabled']) {
    assert.equal((await request({ actor })).status, actor ? 403 : 401);
    assert.equal((await create(valid, { actor })).status, actor ? 403 : 401);
  }
  assert.equal((await create(valid, { actor: 'admin' })).status, 403);
  assert.equal((await create({ ...valid, status: 'resolved' })).status, 400);
  assert.equal((await create({ ...valid, priority: 'invalid' })).status, 400);
  assert.equal((await create({ ...valid, estimated_cost: '-1' })).status, 400);
  assert.equal((await create({ ...valid, title: '   ' })).status, 400);
  assert.equal((await create(valid, { propertyId: otherProperty })).status, 400);
  assert.equal((await create({ ...valid, inspection_id: null }, { propertyId: randomUUID() })).status, 404);

  const key = randomUUID();
  f.control.afterCommitFailure = true;
  assert.equal((await create(valid, { key })).status, 503);
  const retried = await create(valid, { key });
  assert.equal(retried.status, 201);
  const { repair } = await retried.json();
  assert.equal(repair.id, key);
  assert.equal(repair.title, 'Infiltrație');
  assert.equal(repair.inspection_id, inspectionId);
  assert.equal(repair.inspection_date, f.asOfDate);
  assert.equal(repair.estimated_cost, valid.estimated_cost);
  assert.equal(repair.status, 'pending');
  assert.equal(repair.resolved_at, null);
  assert.equal((await create({ ...valid, estimated_cost: '1' }, { key })).status, 409);
  assert.equal((await f.as('owner', 'select id from public.repairs')).rows.length, 1);

  assert.equal((await update(repair, { status: 'in_progress' }, { actor: 'inspector' })).status, 403);
  assert.equal((await update(repair, { status: 'resolved', title: 'new title' })).status, 400);
  assert.equal((await update(repair, { status: 'resolved' }, { propertyId: otherProperty })).status, 404);
  assert.equal((await update(repair, { status: 'resolved' }, { version: null })).status, 400);
  const progress = await update(repair, { status: 'in_progress' });
  assert.equal(progress.status, 200);
  const inProgress = (await progress.json()).repair;
  assert.equal(inProgress.status, 'in_progress');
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
  assert.equal((await update(inProgress, { status: 'pending' })).status, 409);
  const reopened = (await (await update(resolved, { status: 'pending', actual_cost: null })).json()).repair;
  assert.equal(reopened.resolved_at, null);
  assert.equal(reopened.actual_cost, null);
  assert.equal((await (await create(valid, { key })).json()).repair.status, 'pending');

  const independent = (await (await create({ title: 'Ușă', description: 'Balama ruptă', priority: 'low' })).json()).repair;
  assert.equal(independent.inspection_id, null);
  for (const actor of ['admin', 'inspector']) {
    const data = await (await request({ actor })).json();
    assert.deepEqual(data.counts, { pending: 2, in_progress: 0, resolved: 0, unknown: 0 });
    assert.equal(data.repairs.length, 2);
    await assert.rejects(f.as(actor, 'update public.repairs set status = $1 where id = $2', ['resolved', key]), { code: '42501' });
    await assert.rejects(f.as(actor, 'delete from public.repairs where id = $1', [key]), { code: '42501' });
  }
  await assert.rejects(f.as('admin', 'select public.report_property_repair($1,$2,null,$3,$4,$5,null)', [f.propertyId, randomUUID(), 'Test', 'Description', 'low']), { code: '42501' });
  await assert.rejects(f.as('inspector', 'select public.update_property_repair($1,$2,$3,$4,null,false)', [f.propertyId, key, reopened.version, 'resolved']), { code: '42501' });
  await assert.rejects(f.as('anon', 'select public.property_repairs($1,0)', [f.propertyId]), { code: '42501' });
  await assert.rejects(f.as('disabled', 'select public.property_repairs($1,0)', [f.propertyId]), { code: '42501' });

  await f.as('owner', `insert into public.repairs (id,property_id,title,description,status,priority)
    select gen_random_uuid(),$1,'Legacy','Test','legacy','low' from generate_series(1,21)`, [f.propertyId]);
  const first = await (await request()).json();
  assert.equal(first.repairs.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(first.counts.unknown, 21);
  const second = await (await request({ suffix: '?page=2' })).json();
  assert.equal(second.repairs.length, 3);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.repairs, ...second.repairs].map(row => row.id)).size, 23);
});
