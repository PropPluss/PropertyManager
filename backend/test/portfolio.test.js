const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRentFixture } = require('../test-support/rent-fixture');

test('portfolio API aggregates the complete filtered PostgreSQL snapshot', async t => {
  const f = await createRentFixture();
  const server = f.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await f.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/properties`;
  const request = (query = '', actor = 'admin') => fetch(`${base}${query}`, { headers: actor ? { Authorization: `Bearer ${actor}` } : {} });
  const read = async (query = '', actor) => {
    const response = await request(query, actor);
    assert.equal(response.status, 200);
    return response.json();
  };
  await f.as('owner', `insert into public.properties (name,address,county_code,uat_code,latitude,longitude,property_type,surface_area,created_at)
    select 'Property '||lpad(n::text,2,'0'), 'Street '||n,
      case when n<=12 then '012' else '40' end, case when n<=12 then '054975' else 'legacy-UAT' end,
      46,23,case when n<=12 then 'Apartament' else 'Legacy type' end,
      case when n=24 then null else 0.01 end, '2024-01-01'::timestamp+n*interval '1 minute'
    from generate_series(1,24) n`);
  await f.as('owner', `insert into public.rents (property_id,amount,currency,effective_from,created_at) values
    ($1,1,'RON',$2::date-10,'2024-01-01'),
    ($1,123456789012345678901234567890.10,'RON',$2,'2024-01-02'),
    ($1,999,'EUR',$2::date+1,'2024-01-03')`, [f.propertyId, f.asOfDate]);
  await f.as('owner', `insert into public.rents (property_id,amount,currency,effective_from)
    select id,case name when 'Property 01' then 0.20 else 0 end,
      case name when 'Property 01' then 'RON' else 'EUR' end,$1
    from public.properties where name in ('Property 01','Property 02')`, [f.asOfDate]);
  await f.as('owner', `insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition,created_at) values
    (gen_random_uuid(),$1,$2,$3::date-10,'good','2024-01-01'),
    (gen_random_uuid(),$1,$4,$3,'poor','2024-01-02'),
    (gen_random_uuid(),$1,$2,$3::date+1,'good','2024-01-03')`, [f.propertyId, f.actors.inspector, f.asOfDate, f.actors.admin]);
  await f.as('owner', `insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition)
    select gen_random_uuid(),id,$1,$2::date+case when name='Property 03' then 1 else 0 end,
      case name when 'Property 01' then 'fair' when 'Property 02' then 'legacy' else 'good' end
    from public.properties where name in ('Property 01','Property 02','Property 03')`, [f.actors.inspector, f.asOfDate]);
  await f.as('owner', `insert into public.repairs (id,property_id,inspection_id,title,description,status,priority)
    select gen_random_uuid(),property_id,id,'Test','Description','pending','low'
    from public.inspections where property_id=$1 limit 2`, [f.propertyId]);

  await t.test('one read yields all-result counts and exact decimal sums without history multiplication', async () => {
    const before = f.requests.length;
    const data = await read();
    assert.equal(f.requests.length - before, 1);
    assert.equal(f.requests.at(-1).name, 'property_portfolio');
    assert.equal(data.total, 25);
    assert.equal(data.properties.length, 20);
    assert.equal(data.hasMore, true);
    assert.equal(data.summary.propertyCount, 25);
    assert.equal(data.summary.surfaceArea, '84.48');
    assert.equal(data.summary.propertiesWithoutSurface, 1);
    assert.deepEqual(data.summary.currentRentTotals, [
      { currency: 'EUR', amount: '0', propertyCount: 1 },
      { currency: 'RON', amount: '123456789012345678901234567890.30', propertyCount: 2 },
    ]);
    assert.equal(data.summary.propertiesWithoutCurrentRent, 22);
    assert.deepEqual(data.summary.repairs, { available: false });
    assert.equal(data.asOfDate, f.asOfDate);
  });

  await t.test('latest applicable inspection includes other inspectors without exposing observations', async () => {
    const data = await read('', 'inspector');
    assert.deepEqual(data.summary.technicalConditionCounts, { good: 0, fair: 1, poor: 1, uninspected: 22, unknown: 1 });
    assert.equal(data.properties.find(p => p.id === f.propertyId).technicalCondition, 'poor');
    assert.ok(!JSON.stringify(data).includes('observations'));
    assert.ok(!JSON.stringify(data).includes('inspector_id'));
  });

  await t.test('new financial fields are absent at both SQL and API boundaries for inspectors', async () => {
    for (const data of [(await f.as('inspector', 'select public.property_portfolio() as result')).rows[0].result, await read('', 'inspector')]) {
      for (const field of ['currentRentTotals', 'propertiesWithCurrentRent', 'propertiesWithoutCurrentRent']) assert.ok(!Object.hasOwn(data.summary, field));
      assert.ok(data.properties.every(p => !Object.hasOwn(p, 'currentRent')));
    }
  });

  await t.test('pages are stable, disjoint, clamped and share the same aggregate', async () => {
    const first = await read('?page=1&sort=name_asc');
    const second = await read('?page=2&sort=name_asc');
    assert.equal(new Set([...first.properties, ...second.properties].map(p => p.id)).size, 25);
    assert.equal(second.properties.length, 5);
    assert.equal(second.hasMore, false);
    assert.deepEqual(second.summary, first.summary);
    assert.equal((await read('?page=999999')).page, 2);
    assert.deepEqual((await read('?sort=name_asc')).properties, first.properties);
  });

  await t.test('county/UAT normalization preserves raw stored values and aggregates the selected scope', async () => {
    const data = await read('?county_code=0012&uat_code=054975&property_type=Apartament');
    assert.equal(data.total, 13);
    assert.equal(data.summary.surfaceArea, '84.37');
    assert.deepEqual(data.summary.byCounty, [{ code: '12', propertyCount: 13 }]);
    assert.ok(data.properties.some(p => p.county_code === '012'));
    assert.equal(data.appliedFilters.county_code, '12');
    const none = await read('?county_code=40&uat_code=54975&page=12');
    assert.equal(none.total, 0); assert.equal(none.page, 1);
    assert.equal(none.summary.surfaceArea, null);
    assert.deepEqual(none.summary.currentRentTotals, []);
  });

  await t.test('type and legacy geographic options describe the full portfolio independent of current filter/page', async () => {
    const data = await read('?q=Central');
    assert.equal(data.total, 1);
    assert.deepEqual(data.filterOptions.propertyTypes, ['Apartament', 'Legacy type']);
    assert.ok(data.filterOptions.uatCodes.some(o => o.code === 'legacy-UAT'));
    assert.equal((await read('?property_type=Legacy%20type')).total, 12);
  });

  await t.test('search is a literal case-insensitive substring, including wildcard and SQL syntax', async () => {
    await f.as('owner', `update public.properties set address='100% _ (special)' where name='Property 24'`);
    assert.equal((await read('?q=cEnTrAl')).total, 1);
    for (const q of ['%', '_', '(special)']) assert.equal((await read('?q=' + encodeURIComponent(q))).total, 1);
    assert.equal((await read('?q=' + encodeURIComponent("' OR 1=1; DROP TABLE properties;--"))).total, 0);
    assert.equal((await read()).total, 25);
  });

  await t.test('malformed query parameters fail before reaching the data service', async () => {
    for (const query of ['?page=0','?page=1&page=2','?q=a&q=b','?unknown=x','?sort=amount','?uat_code=1','?q='+ 'a'.repeat(201)]) {
      const before = f.requests.length;
      assert.equal((await request(query)).status, 400, query);
      assert.equal(f.requests.length, before);
    }
  });

  await t.test('SQL independently validates parameters and current account/role', async () => {
    for (const [page, filters] of [[0,{}],[1,[]],[1,{q:10}],[1,{unknown:'a'}],[1,{uat_code:'1'}],[1,{sort:'bad'}]]) {
      await assert.rejects(f.as('admin','select public.property_portfolio($1,$2)',[page,filters]), { code: '22023' });
    }
    for (const actor of ['anon', 'temporary', 'disabled']) {
      await assert.rejects(f.as(actor,'select public.property_portfolio()'), { code: '42501' });
      assert.equal((await request('', actor)).status, actor === 'anon' ? 401 : 403);
    }
    assert.equal((await request('', null)).status, 401);
    await f.as('owner', `update auth.users set raw_app_meta_data='{"role":"viewer"}' where id=$1`, [f.actors.admin]);
    await assert.rejects(f.as('admin','select public.property_portfolio()'), { code: '42501' });
    await f.as('owner', `update auth.users set raw_app_meta_data='{"role":"admin"}' where id=$1`, [f.actors.admin]);
  });

  await t.test('deleting the last result on a final page returns an existing page with refreshed totals', async () => {
    await f.as('owner', `insert into public.properties (name,address,county_code,uat_code,latitude,longitude,property_type)
      select 'DeleteOnly '||n,'Address','12','54975',46,23,'Test' from generate_series(1,21) n`);
    const before = await read('?q=DeleteOnly&page=2');
    assert.equal(before.properties.length, 1);
    const response = await fetch(`${base}/${before.properties[0].id}`, { method:'DELETE', headers:{ Authorization:'Bearer admin', 'If-Match':`"${before.properties[0].updated_at}"` } });
    assert.equal(response.status, 204);
    const after = await read('?q=DeleteOnly&page=2');
    assert.equal(after.page, 1); assert.equal(after.total, 20); assert.equal(after.properties.length, 20);
    await f.as('owner', "delete from public.properties where name like 'DeleteOnly %'");
  });

  await t.test('provider failures keep safe errors and never silently downgrade a configured dashboard', async () => {
    for (const [error, status] of [[{ code:'42501' },403],[{code:'private_provider_detail', status:503},503]]) {
      f.control.error = { ...error, message:'private provider stack' };
      const before = f.requests.length;
      const response = await request();
      assert.equal(response.status,status);
      assert.equal(f.requests.length-before,1);
      assert.ok(!(await response.text()).includes('private provider stack'));
    }
  });

  await t.test('missing dashboard SQL preserves only the basic list and does not ignore requested filters', async () => {
    await f.as('owner', 'drop function public.property_portfolio(integer,jsonb)');
    const basic = await read();
    assert.equal(basic.portfolioAvailable,false); assert.equal(basic.properties.length,20);
    const filtered = await request('?q=Central');
    assert.equal(filtered.status,503);
    assert.equal((await filtered.json()).error.code,'DASHBOARD_NOT_CONFIGURED');
    const file = await fs.readFile(path.join(__dirname,'../sql/010_property_dashboard.sql'),'utf8');
    await f.db.exec(file); await f.db.exec(file);
    assert.equal((await read()).total,25);
  });
});
