const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRentFixture } = require('../test-support/rent-fixture');

test('rent APIs execute the actual PostgreSQL functions and enforce history integrity', async t => {
  const f = await createRentFixture();
  const server = f.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await f.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/properties`;
  const valid = { amount: '2500.00', currency: 'RON', effective_from: f.asOfDate };
  async function request({ method = 'GET', actor = 'admin', id = f.propertyId, body, key = randomUUID(), suffix = '/rents' } = {}) {
    return fetch(`${base}/${id}${suffix}`, {
      method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}),
        'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const post = (body = valid, options = {}) => request({ method: 'POST', body, ...options });
  const clear = () => f.as('owner', 'delete from public.rents');
  const rows = () => f.as('owner', 'select id, amount::text as amount from public.rents');

  await t.test('empty history is distinct from a missing property and returns a business date', async () => {
    const response = await request();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { rents: [], currentRent: null, page: 1, hasMore: false, asOfDate: f.asOfDate });
    assert.equal((await request({ id: randomUUID() })).status, 404);
    assert.equal((await request({ id: 'invalid' })).status, 400);
  });

  await t.test('role and temporary-password guards stop calls before the data boundary', async () => {
    const before = f.requests.length;
    for (const actor of [null, 'inspector', 'temporary', 'disabled']) {
      assert.equal((await request({ actor })).status, actor ? 403 : 401);
      assert.equal((await post(valid, { actor })).status, actor ? 403 : 401);
    }
    assert.equal(f.requests.length, before);
  });

  await t.test('creation normalizes decimal text/currency and returns the inserted row as current', async () => {
    const key = randomUUID();
    const response = await post({ ...valid, amount: '0002500.1', currency: ' ron ' }, { key });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.rent.id, key);
    assert.equal(result.rent.amount, '2500.10');
    assert.equal(result.rent.currency, 'RON');
    assert.equal(result.rent.property_id, f.propertyId);
    assert.deepEqual(result.currentRent, result.rent);
    assert.equal(result.asOfDate, f.asOfDate);
  });

  await t.test('large amounts are exact strings and zero is a configured current value', async () => {
    await clear();
    const amount = '123456789012345678901234567890.99';
    const result = await (await post({ ...valid, amount })).json();
    assert.equal(result.rent.amount, amount);
    assert.equal((await (await request()).json()).currentRent.amount, amount);
    const zero = await (await post({ ...valid, amount: '0' })).json();
    assert.equal(zero.currentRent.amount, '0.00');
    assert.equal((await rows()).rows.length, 2);
  });

  await t.test('future and backdated entries preserve history and do not replace the applicable row', async () => {
    await clear();
    const current = await (await post({ ...valid, effective_from: await f.shiftDate(-1) })).json();
    await post({ ...valid, amount: '999.00', currency: 'EUR', effective_from: await f.shiftDate(10) });
    await post({ ...valid, amount: '100.00', effective_from: await f.shiftDate(-10) });
    const result = await (await request()).json();
    assert.equal(result.rents.length, 3);
    assert.equal(result.rents[0].currency, 'EUR');
    assert.equal(result.currentRent.id, current.rent.id);
  });

  await t.test('same-date corrections append rows and the latest stored timestamp wins', async () => {
    await clear();
    const previous = await (await post()).json();
    const next = await (await post({ ...valid, amount: '500.50', currency: 'EUR' })).json();
    assert.notEqual(previous.rent.id, next.rent.id);
    assert.equal(next.currentRent.id, next.rent.id);
    assert.equal((await rows()).rows.length, 2);
    const result = await (await request()).json();
    assert.equal(result.rents[0].id, next.rent.id);
    assert.equal(result.rents[1].amount, '2500.00');
  });

  await t.test('the shared projection has a deterministic ID tie-break and explicit date scope', async () => {
    await clear();
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    for (const id of [first, second]) await f.as('owner', `insert into public.rents values ($1,$2,12.34,'RON','2024-01-01','2024-01-01 12:00:00')`, [id, f.propertyId]);
    assert.equal((await f.as('owner', "select id from property_manager_private.current_rent_rows('2024-01-01',$1)", [f.propertyId])).rows[0].id, second);
    assert.equal((await f.as('owner', "select id from property_manager_private.current_rent_rows('2023-12-31',$1)", [f.propertyId])).rows.length, 0);
  });

  await t.test('current rent is independent of the visible history page, including many future entries', async () => {
    await clear();
    const current = await (await post()).json();
    await f.as('owner', `insert into public.rents (property_id,amount,currency,effective_from)
      select $1, n, 'EUR', $2::date+n from generate_series(1,21) n`, [f.propertyId, f.asOfDate]);
    const first = await (await request()).json();
    assert.equal(first.rents.length, 20);
    assert.equal(first.hasMore, true);
    assert.ok(first.rents.every(rent => rent.id !== current.rent.id));
    assert.equal(first.currentRent.id, current.rent.id);
    const second = await (await request({ suffix: '/rents?page=2' })).json();
    assert.equal(second.rents.length, 2);
    assert.equal(second.hasMore, false);
    assert.equal(second.currentRent.id, current.rent.id);
  });

  await t.test('identical and normalized retries create one row even with simultaneous HTTP submissions', async () => {
    await clear();
    const key = randomUUID();
    const responses = await Promise.all([
      post({ ...valid, amount: '01.0' }, { key }),
      post({ ...valid, amount: '1.00' }, { key: key.toUpperCase() }),
      post({ ...valid, amount: '1' }, { key }),
    ]);
    assert.ok(responses.every(response => response.status === 201));
    const data = await Promise.all(responses.map(response => response.json()));
    assert.ok(data.every(value => value.rent.id === key));
    assert.equal((await rows()).rows.length, 1);
  });

  await t.test('same key with different values or a different property fails without disclosing the old row', async () => {
    await clear();
    const key = randomUUID();
    await post(valid, { key });
    assert.equal((await post({ ...valid, amount: '1' }, { key })).status, 409);
    const other = randomUUID();
    await f.as('owner', `insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type)
      values ($1,'Other','Other','12','54975',46,23,'Apartament')`, [other]);
    const response = await post(valid, { id: other, key });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error.code, 'RENT_CONFLICT');
    assert.equal(body.rent, undefined);
    assert.equal((await rows()).rows.length, 1);
    assert.equal((await rows()).rows[0].amount, '2500.00');
  });

  const invalid = [
    ['numeric amount', { ...valid, amount: 12.34 }], ['negative', { ...valid, amount: '-1' }],
    ['three decimals', { ...valid, amount: '1.234' }], ['exponent', { ...valid, amount: '1e3' }],
    ['NaN', { ...valid, amount: 'NaN' }], ['Infinity', { ...valid, amount: 'Infinity' }],
    ['comma at API', { ...valid, amount: '1,00' }], ['missing amount', { currency: 'RON', effective_from: f.asOfDate }],
    ['too large', { ...valid, amount: '1'.repeat(31) }], ['unsupported currency', { ...valid, currency: 'USD' }],
    ['impossible date', { ...valid, effective_from: '2024-02-30' }], ['year zero', { ...valid, effective_from: '0000-01-01' }],
    ['injected property', { ...valid, property_id: randomUUID() }], ['injected ID', { ...valid, id: randomUUID() }],
    ['injected timestamp', { ...valid, created_at: '2020-01-01' }], ['array', []], ['null', null],
  ];
  for (const [name, body] of invalid) await t.test(`validation rejects ${name} before SQL`, async () => {
    const before = f.requests.length;
    const response = await post(body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, body === null ? 'INVALID_JSON' : 'INVALID_RENT');
    assert.equal(f.requests.length, before);
  });

  await t.test('invalid page and idempotency keys are bounded and rejected', async () => {
    for (const page of ['0','-1','1.5','1000000','abc']) assert.equal((await request({ suffix: `/rents?page=${page}` })).status, 400);
    assert.equal((await post(valid, { key: 'invalid' })).status, 400);
    assert.equal((await post(valid, { id: randomUUID() })).status, 404);
  });

  await t.test('an unconfirmed committed save can be retried explicitly without duplication or automatic retries', async () => {
    await clear();
    const key = randomUUID(), before = f.requests.length;
    f.control.afterCommitFailure = true;
    const response = await post(valid, { key });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'RENT_SERVICE_UNAVAILABLE');
    assert.equal(f.requests.length, before+1);
    assert.equal((await rows()).rows.length, 1);
    assert.equal((await post(valid, { key })).status, 201);
    assert.equal((await rows()).rows.length, 1);
  });

  await t.test('missing SQL and provider failures return safe errors', async () => {
    f.control.error = { code: 'PGRST202', message: 'Provider detail', status: 404 };
    const missing = await request();
    assert.equal(missing.status, 503);
    assert.equal((await missing.json()).error.code, 'RENT_MANAGEMENT_NOT_CONFIGURED');
    f.control.error = { code: 'upstream', message: 'secret provider detail', status: 500 };
    const failure = await request();
    assert.equal(failure.status, 503);
    assert.ok(!JSON.stringify(await failure.json()).includes('secret provider detail'));
  });

  await t.test('direct SQL/RPC access obeys role checks and append-only permissions', async () => {
    for (const actor of ['anon','inspector','temporary','disabled']) {
      await assert.rejects(f.as(actor, 'select public.property_rent_history($1,0)', [f.propertyId]), e => e.code === '42501');
      await assert.rejects(f.as(actor, 'select public.record_property_rent($1,$2,$3,$4,$5)',
        [f.propertyId, randomUUID(), '1', 'RON', f.asOfDate]), e => e.code === '42501');
      if (actor === 'anon') await assert.rejects(f.as(actor, 'select * from public.rents'), e => e.code === '42501');
      else assert.equal((await f.as(actor, 'select * from public.rents')).rows.length, 0);
    }
    for (const statement of ['insert into public.rents (property_id,amount,currency,effective_from) values ($1,1,\'RON\',current_date)',
      'update public.rents set amount=1 where property_id=$1', 'delete from public.rents where property_id=$1']) {
      await assert.rejects(f.as('admin', statement, [f.propertyId]), e => e.code === '42501');
    }
    await assert.rejects(f.as('admin', 'select * from property_manager_private.current_rent_rows(current_date)'), e => e.code === '42501');
    await assert.rejects(f.as('admin', 'truncate public.rents'), e => e.code === '42501');
    await assert.rejects(f.as('admin', 'select public.record_property_rent($1,$2,$3,$4,$5)',
      [f.propertyId, randomUUID(), '1.234', 'RON', f.asOfDate]), e => e.code === '22023');
  });

  await t.test('restrictive reads withstand an extra permissive policy and current account changes override old identity', async () => {
    await f.as('owner', 'create policy fixture_allow_all_read on public.rents for select to authenticated using (true)');
    assert.equal((await f.as('inspector', 'select * from public.rents')).rows.length, 0);
    await f.as('owner', 'drop policy fixture_allow_all_read on public.rents');
    await f.as('owner', 'create policy fixture_allow_anon_read on public.rents for select to anon using (true)');
    await assert.rejects(f.as('anon', 'select * from public.rents'), e => e.code === '42501');
    await f.as('owner', 'drop policy fixture_allow_anon_read on public.rents');
    for (const metadata of [{ role: 'inspector' }, { role: 'admin', account_disabled: true }, { role: 'admin', must_change_password: true }]) {
      await f.as('owner', 'update auth.users set raw_app_meta_data=$1 where id=$2', [metadata, f.actors.admin]);
      assert.equal((await request()).status, 403);
      await assert.rejects(f.as('admin', 'select public.property_rent_history($1,0)', [f.propertyId]), e=>e.code==='42501');
    }
    await f.as('owner', 'update auth.users set raw_app_meta_data=$1 where id=$2', [{ role: 'admin' }, f.actors.admin]);
  });

  await t.test('legacy high-precision/currency rows survive reads and re-running the migration', async () => {
    await clear();
    const amount = '98765432109876543210.123456789';
    await f.as('owner', 'insert into public.rents (property_id,amount,currency,effective_from) values ($1,$2,\'USD\',$3)', [f.propertyId, amount, f.asOfDate]);
    await f.db.exec(await fs.readFile(path.join(__dirname, '../sql/009_rent_management.sql'), 'utf8'));
    const result = await (await request()).json();
    assert.equal(result.currentRent.amount, amount);
    assert.equal(result.currentRent.currency, 'USD');
    assert.equal((await rows()).rows.length, 1);
  });

  await t.test('an existing lower-scale numeric column cannot silently round a new amount', async () => {
    await clear();
    await f.as('owner', 'alter table public.rents alter column amount type numeric(30,1)');
    try {
      assert.equal((await post({ ...valid, amount: '1.23' })).status, 400);
      assert.equal((await rows()).rows.length, 0);
    } finally {
      await f.as('owner', 'alter table public.rents alter column amount type numeric');
    }
  });

  await t.test('Bucharest business date does not depend on the caller timezone; write timestamp uses UTC', async () => {
    await f.as('owner', "set timezone='America/Los_Angeles'");
    const result = await (await post()).json();
    assert.equal(result.asOfDate, f.asOfDate);
    const clock = await f.as('owner', "select abs(extract(epoch from (created_at - (now() at time zone 'UTC')))) < 30 as correct from public.rents where id=$1", [result.rent.id]);
    assert.equal(clock.rows[0].correct, true);
    await f.as('owner', "set timezone='UTC'");
  });

  await t.test('property deletion removes rent history through the API transaction', async () => {
    const property = await (await request({ suffix: '' })).json();
    await assert.rejects(f.as('admin', 'delete from public.properties where id=$1', [f.propertyId]), { code: '23503' });
    const response = await fetch(`${base}/${f.propertyId}`, { method: 'DELETE', headers: {
      Authorization: 'Bearer admin', 'If-Match': `"${property.property.updated_at}"`,
    } });
    assert.equal(response.status, 204);
    assert.equal((await f.as('owner', 'select id from public.properties where id=$1', [f.propertyId])).rows.length, 0);
    assert.equal((await f.as('owner', 'select id from public.rents where property_id=$1', [f.propertyId])).rows.length, 0);
  });
});
