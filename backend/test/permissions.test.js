const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createRentFixture } = require('../test-support/rent-fixture');

test('T23 permission matrix uses actual PostgreSQL policies and application routes', async t => {
  const f=await createRentFixture({ accountManagement:true });
  const server=f.app.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{ await new Promise(resolve=>server.close(resolve)); await f.close(); });
  const base=`http://127.0.0.1:${server.address().port}/api`;
  const property={name:'Permission test',address:'Address',county_code:'127',uat_code:'54975',latitude:46,longitude:23,property_type:'Apartament',surface_area:'123456789012345.123456'};
  function request(suffix='/properties',{actor='admin',method='GET',body,headers={}}={}) {
    return fetch(base+suffix,{method,headers:{...(actor?{Authorization:`Bearer ${actor}`} : {}),'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
  }
  async function create() {
    const response=await request('/properties',{method:'POST',body:property});
    assert.equal(response.status,201); return (await response.json()).property;
  }
  const deniedWrite=async(actor,sql,params=[])=>{
    try { const result=await f.as(actor,sql,params); assert.equal(result.affectedRows,0,`${actor}: ${sql}`); }
    catch(error) { assert.equal(error.code,'42501'); }
  };

  for(const actor of ['admin','inspector']) await t.test(`PERM-01 ${actor}: permitted property/inspection reads and map projection`,async()=>{
    for(const suffix of ['/properties',`/properties/${f.propertyId}`,'/properties/map',`/properties/${f.propertyId}/map-summary`,`/properties/${f.propertyId}/inspections`]) {
      const response=await request(suffix,{actor}); assert.equal(response.status,200,suffix);
      const data=await response.json();
      assert.ok(!JSON.stringify(data).includes('accessToken'));
      if(suffix.endsWith('/map')) assert.deepEqual(Object.keys(data.locations[0]).sort(),[
        'county_code','id','latitude','longitude','needs_repairs','property_type','technical_condition','uat_code',
      ]);
    }
    assert.equal((await f.as(actor,'select id from public.properties')).rows.length,1);
  });

  for(const actor of ['inspector','temporary','disabled',null]) await t.test(`PERM-02 ${actor||'anonymous'}: property writes denied before the data boundary`,async()=>{
    const before=f.requests.length;
    for(const [suffix,method,body] of [['/properties','POST',property],[`/properties/${f.propertyId}`,'PATCH',{name:'Attack'}],[`/properties/${f.propertyId}`,'DELETE',undefined]]) {
      assert.equal((await request(suffix,{actor,method,body,headers:{'If-Match':'"2026-01-01T00:00:00"'}})).status,actor?403:401);
    }
    assert.equal(f.requests.length,before);
  });

  for(const actor of ['temporary','disabled',null]) await t.test(`PERM-03 ${actor||'anonymous'}: all feature reads/writes respect account gates`,async()=>{
    const before=f.requests.length;
    for(const [suffix,method,body] of [
      ['/properties','GET'],['/properties/map','GET'],[`/properties/${f.propertyId}`,'GET'],
      [`/properties/${f.propertyId}/map-summary`,'GET'],
      [`/properties/${f.propertyId}/inspections`,'GET'],[`/properties/${f.propertyId}/rents`,'GET'],
      [`/properties/${f.propertyId}/rents`,'POST',{amount:'1',currency:'RON',effective_from:f.asOfDate}],
      [`/properties/${f.propertyId}/inspections`,'POST',{inspection_date:f.asOfDate,technical_condition:'good'}],['/users','GET'],
    ]) assert.equal((await request(suffix,{actor,method,body})).status,actor?403:401,`${method} ${suffix}`);
    assert.equal(f.requests.length,before);
    assert.equal((await request('/auth/me',{actor})).status,actor==='temporary'?200:actor?403:401);
  });

  await t.test('PERM-04: direct SQL property mutations permit admin and deny inspector/disabled/temporary/anonymous',async()=>{
    const id=randomUUID();
    for(const actor of ['inspector','temporary','disabled','anon']) {
      await assert.rejects(f.as(actor,`insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type) values ($1,'Attack','A','127','54975',46,23,'Test')`,[id]),{code:'42501'});
      await deniedWrite(actor,'update public.properties set name=$2 where id=$1',[f.propertyId,'Attack']);
      await deniedWrite(actor,'delete from public.properties where id=$1',[f.propertyId]);
    }
    const p=await create();
    assert.equal(p.surface_area,property.surface_area);
    const updated=await request(`/properties/${p.id}`,{method:'PATCH',body:{name:'Updated'},headers:{'If-Match':`"${p.updated_at}"`}});
    assert.equal(updated.status,200);
    const saved=(await updated.json()).property;
    assert.equal(saved.name,'Updated');
    const stale=await request(`/properties/${p.id}`,{method:'PATCH',body:{name:'Lost update'},headers:{'If-Match':`"${p.updated_at}"`}});
    assert.equal(stale.status,409); assert.equal((await stale.json()).error.code,'PROPERTY_MODIFIED');
    assert.equal((await request(`/properties/${p.id}`,{method:'DELETE',headers:{'If-Match':`"${saved.updated_at}"`}})).status,204);
  });

  await t.test('PERM-05: user metadata cannot grant administrator rights and a demotion invalidates the existing identity',async()=>{
    await f.as('owner',`update auth.users set raw_user_meta_data=raw_user_meta_data||'{"role":"admin"}' where id=$1`,[f.actors.inspector]);
    assert.equal((await request('/users',{actor:'inspector'})).status,403);
    assert.equal((await f.as('inspector','select property_manager_private.t8_current_role() as role')).rows[0].role,'inspector');
    await f.as('owner',`update auth.users set raw_app_meta_data='{"role":"inspector"}' where id=$1`,[f.actors.admin]);
    assert.equal((await request('/properties',{method:'POST',body:property})).status,403);
    assert.equal((await request(`/properties/${f.propertyId}/rents`)).status,403);
    const data=await (await request('/properties')).json();
    assert.ok(!Object.hasOwn(data.summary,'currentRentTotals'));
    await f.as('owner',`update auth.users set raw_app_meta_data='{"role":"admin"}' where id=$1`,[f.actors.admin]);
  });

  await t.test('PERM-06: current ban/disable/password flags override an already issued identity at SQL and API boundaries',async()=>{
    for(const patch of [{account_disabled:true},{must_change_password:true}]) {
      await f.as('owner',`update auth.users set raw_app_meta_data=$2 where id=$1`,[f.actors.admin,{role:'admin',...patch}]);
      assert.equal((await request()).status,403);
      assert.equal((await f.as('admin','select id from public.properties')).rows.length,0);
      await assert.rejects(f.as('admin','select public.property_portfolio()'),{code:'42501'});
      await assert.rejects(f.as('admin','select public.property_rent_history($1,0)',[f.propertyId]),{code:'42501'});
      assert.equal((await f.as('admin','select public.property_inspection_history($1,0) as data',[f.propertyId])).rows[0].data,null);
    }
    await f.as('owner',`update auth.users set raw_app_meta_data='{"role":"admin"}',banned_until=now()+interval '1 day' where id=$1`,[f.actors.admin]);
    assert.equal((await request()).status,403);
    assert.equal((await f.as('admin','select property_manager_private.t8_current_role() as role')).rows[0].role,null);
    await f.as('owner','update auth.users set banned_until=null where id=$1',[f.actors.admin]);
  });

  await t.test('PERM-07: inspector owns inspection writes; admin and another inspector cannot modify those rows directly',async()=>{
    const id=randomUUID();
    await f.as('inspector',`insert into public.inspections (id,property_id,inspector_id,inspection_date,technical_condition) values ($1,$2,$3,$4,'good')`,[id,f.propertyId,f.actors.inspector,f.asOfDate]);
    await deniedWrite('admin',"update public.inspections set technical_condition='poor' where id=$1",[id]);
    await f.as('owner',`update auth.users set raw_app_meta_data='{"role":"inspector"}' where id=$1`,[f.actors.temporary]);
    await deniedWrite('temporary',"update public.inspections set technical_condition='poor' where id=$1",[id]);
    assert.equal((await f.as('inspector',"update public.inspections set technical_condition='fair' where id=$1",[id])).affectedRows,1);
    await assert.rejects(f.as('inspector','update public.inspections set inspector_id=$2 where id=$1',[id,f.actors.temporary]),{code:'42501'});
    await f.as('owner','delete from public.inspections where id=$1',[id]);
    await f.as('owner',`update auth.users set raw_app_meta_data='{"role":"inspector","must_change_password":true}' where id=$1`,[f.actors.temporary]);
  });

  await t.test('DATA-01: property deletion removes its entire history, rolls back on failure, and requires admin access', async () => {
    const target = await create();
    const other = await create();
    const insertRent = "insert into public.rents(property_id,amount,currency,effective_from) values ($1,1,'RON',$2)";
    async function addHistory(id) {
      await f.as('owner', insertRent, [id, f.asOfDate]);
      await f.as('inspector', "select public.register_property_inspection($1,$2,$3,'poor',null,$4)", [
        id, randomUUID(), f.asOfDate, { title: 'Test', description: 'Description', priority: 'low' },
      ]);
    }
    async function counts(id) {
      const { rows } = await f.as('owner', `select
        (select count(*)::int from public.properties where id=$1) as properties,
        (select count(*)::int from public.rents where property_id=$1) as rents,
        (select count(*)::int from public.inspections where property_id=$1) as inspections,
        (select count(*)::int from public.repairs where property_id=$1) as repairs`, [id]);
      return rows[0];
    }
    const remove = (record, version = record.updated_at) => request(`/properties/${record.id}`, {
      method: 'DELETE', headers: { 'If-Match': `"${version}"` },
    });
    const full = { properties: 1, rents: 1, inspections: 1, repairs: 1 };
    await addHistory(target.id);
    await addHistory(other.id);
    for (const actor of ['inspector', 'temporary', 'disabled', 'anon']) {
      await assert.rejects(f.as(actor, 'select public.delete_property_with_history($1,$2)',
        [target.id, target.updated_at]), { code: '42501' });
    }
    const stale = await remove(target, '2020-01-01T00:00:00');
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'PROPERTY_MODIFIED');
    assert.deepEqual(await counts(target.id), full);

    await f.as('owner', 'create table public.test_property_reference (property_id uuid references public.properties(id))');
    await f.as('owner', 'insert into public.test_property_reference values ($1)', [target.id]);
    const blocked = await remove(target);
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).error.code, 'PROPERTY_IN_USE');
    assert.deepEqual(await counts(target.id), full);
    await f.as('owner', 'drop table public.test_property_reference');

    f.control.beforePropertyDelete = () => addHistory(target.id);
    assert.equal((await remove(target)).status, 204);
    assert.deepEqual(await counts(target.id), { properties: 0, rents: 0, inspections: 0, repairs: 0 });
    assert.deepEqual(await counts(other.id), full);
    assert.equal((await remove(target)).status, 404);
    await assert.rejects(f.as('owner', insertRent, [target.id, f.asOfDate]), { code: '23503' });
    assert.equal((await remove(other)).status, 204);
  });

  await t.test('PORTFOLIO-DB-01: inspection date/timestamp/ID ties and future exclusions are deterministic',async()=>{
    const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002',future='00000000-0000-4000-8000-000000000003';
    await f.as('owner',`insert into public.inspections(id,property_id,inspector_id,inspection_date,technical_condition,created_at) values
      ($1,$4,$5,$6,'good','2024-01-01'),($2,$4,$5,$6,'poor','2024-01-01'),($3,$4,$5,$6::date+1,'fair','2024-01-02')`,
    [first,second,future,f.propertyId,f.actors.inspector,f.asOfDate]);
    const data=await (await request()).json();
    assert.equal(data.properties[0].technicalCondition,'poor');
    assert.equal(data.summary.technicalConditionCounts.poor,1);
    await f.as('owner','delete from public.inspections where property_id=$1',[f.propertyId]);
  });

  await t.test('PERM-08: RPC grants and private helpers cannot be used to bypass allowed projections',async()=>{
    for(const actor of ['admin','inspector']) {
      await assert.rejects(f.as(actor,"select property_manager_private.canonical_admin_code('0127')"),{code:'42501'});
      await assert.rejects(f.as(actor,'select * from property_manager_private.current_rent_rows(current_date)'),{code:'42501'});
      await assert.rejects(f.as(actor,'select * from auth.users'),{code:'42501'});
    }
    for(const sql of ['select public.property_portfolio()', 'select public.property_rent_history($1,0)', 'select public.property_inspection_history($1,0)']) {
      await assert.rejects(f.as('anon',sql,sql.includes('$1')?[f.propertyId]:[]),{code:'42501'});
    }
    const functions=(await f.as('owner',`select proname,prosecdef,proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and proname in ('property_portfolio','property_rent_history','record_property_rent','property_inspection_history','delete_property_with_history')`)).rows;
    assert.equal(functions.length,5);
    for(const fn of functions) {
      assert.equal(fn.prosecdef,true,fn.proname);
      assert.ok(fn.proconfig.some(value=>value==='search_path=""'),fn.proname);
    }
  });

  await t.test('AUTH-UI-01 boundary: temporary password replacement clears the DB gate and invalidates the old password',async()=>{
    const response=await request('/auth/password',{actor:'temporary',method:'PUT',body:{currentPassword:'Fixture-pass-123!',newPassword:'Fixture-new-pass-456!'}});
    assert.equal(response.status,204);
    assert.equal(await f.auth.login('temporary@example.test','Fixture-pass-123!'),null);
    assert.ok(await f.auth.login('temporary@example.test','Fixture-new-pass-456!'));
    assert.equal((await request('/properties',{actor:'temporary'})).status,200);
    assert.equal((await f.as('temporary','select id from public.properties')).rows.length,1);
  });
});
