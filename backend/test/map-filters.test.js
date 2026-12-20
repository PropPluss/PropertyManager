const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createRentFixture } = require('../test-support/rent-fixture');

test('map filters use portfolio conditions and open repairs with or without the optimized RPC', async t => {
  const fixture = await createRentFixture();
  const server = fixture.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fixture.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/properties/map`;
  const otherInspector = randomUUID();
  const anotherProperty = randomUUID();
  const inspected = randomUUID();
  await fixture.as('owner', `insert into auth.users (id,email,raw_app_meta_data)
    values ($1,'other-inspector@example.test','{"role":"inspector"}')`, [otherInspector]);
  await fixture.as('owner', `insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type)
    values ($1,'Altă proprietate','Stradă','127','54975',46.77,23.61,'Casă')`, [anotherProperty]);
  await fixture.as('owner', `insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition)
    values ($1,$2,$3,$4,'fair'), ($5,$2,$3,$6,'good')`,
  [inspected, fixture.propertyId, otherInspector, fixture.asOfDate, randomUUID(), await fixture.shiftDate(1)]);
  await fixture.as('owner', `insert into public.repairs (id,property_id,inspection_id,title,description,status,priority)
    values ($1,$2,$3,'Reparație','Test','in_progress','high'), ($4,$2,$3,'Rezolvată','Test','resolved','low')`,
  [randomUUID(), fixture.propertyId, inspected, randomUUID()]);

  async function locations(actor) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${actor}` } });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.filtersAvailable, true);
    return data.locations;
  }

  const inspector = await locations('inspector');
  assert.deepEqual(await locations('admin'), inspector);
  assert.deepEqual(inspector.find(row => row.id === fixture.propertyId), {
    id: fixture.propertyId, county_code: '12', uat_code: '54975', latitude: 46.77, longitude: 23.59,
    property_type: 'Apartament', technical_condition: 'fair', needs_repairs: true,
  });
  assert.equal(inspector.find(row => row.id === anotherProperty).technical_condition, 'uninspected');
  assert.equal(inspector.find(row => row.id === anotherProperty).needs_repairs, false);
  for (const actor of ['anon', 'temporary', 'disabled']) {
    await assert.rejects(fixture.as(actor, 'select * from public.property_map_filter_locations(null)'), { code: '42501' });
  }

  await fixture.as('owner', 'drop function public.property_map_filter_locations(uuid)');
  assert.deepEqual(await locations('inspector'), inspector);
});
