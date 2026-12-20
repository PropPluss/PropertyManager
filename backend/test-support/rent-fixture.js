const fs = require('node:fs/promises');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createApp } = require('../app');
const { createDataClientFactory } = require('../lib/data-client');
const { createPropertyService } = require('../services/properties');
const { createInspectionService } = require('../services/inspections');
const { createRentService } = require('../services/rents');
const { createRepairService } = require('../services/repairs');
const { unauthorized, forbidden } = require('../lib/errors');
const { isUuid } = require('../lib/validation');

const ACTORS = {
  admin: '11111111-1111-4111-8111-111111111111',
  inspector: '22222222-2222-4222-8222-222222222222',
  temporary: '33333333-3333-4333-8333-333333333333',
  disabled: '44444444-4444-4444-8444-444444444444',
};
const PROPERTY_ID = '55555555-5555-4555-8555-555555555555';

async function createRentFixture({ resolveToken = token => token, accountManagement = false } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb, raw_user_meta_data jsonb, banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated, anon;
    create table public.properties (
      id uuid primary key default gen_random_uuid(), name varchar not null, address varchar not null,
      county_code varchar not null, uat_code varchar not null, latitude double precision not null,
      longitude double precision not null, property_type varchar not null, surface_area numeric,
      construction_year integer, purchase_date date, purchase_price numeric, description text,
      created_at timestamp not null default now(), updated_at timestamp not null default now()
    );
    create table public.inspections (
      id uuid primary key, property_id uuid references public.properties(id), inspector_id uuid references auth.users(id),
      inspection_date date, technical_condition varchar, observations text, created_at timestamp default now(), updated_at timestamp default now()
    );
    create table public.repairs (
      id uuid primary key, property_id uuid not null references public.properties(id), inspection_id uuid references public.inspections(id),
      title varchar not null, description text not null, status varchar not null, priority varchar not null,
      estimated_cost numeric, actual_cost numeric, created_at timestamp default now(), resolved_at timestamp
    );
    create table public.rents (
      id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties(id),
      amount numeric not null, currency varchar(3) not null, effective_from date not null, created_at timestamp not null default now()
    );
    alter table public.properties enable row level security;
    alter table public.inspections enable row level security;
    alter table public.repairs enable row level security;
    alter table public.rents enable row level security;
    grant all on public.properties, public.inspections, public.repairs, public.rents to anon, authenticated;
  `);
  for (const [actor, id] of Object.entries(ACTORS)) {
    await db.query('insert into auth.users values ($1,$2,$3,$4,null)', [id, `${actor}@example.test`, {
      role: actor === 'inspector' || actor === 'temporary' ? 'inspector' : 'admin',
      must_change_password: actor === 'temporary', account_disabled: actor === 'disabled',
    }, { display_name: actor === 'admin' ? 'Administrator Test' : 'Inspector Test' }]);
  }
  await db.query(`insert into public.properties (id,name,address,county_code,uat_code,latitude,longitude,property_type,surface_area)
    values ($1,'Apartament Central','Strada Exemplu 10','12','54975',46.77,23.59,'Apartament',84.25)`, [PROPERTY_ID]);
  for (const file of ['008_property_access.sql', '017_inspection_registration.sql', '018_inspection_edit_and_history.sql', '009_rent_management.sql', '010_property_dashboard.sql', '020_repair_management.sql', '021_repairs_with_inspections.sql', '022_property_deletion.sql', '023_map_filters.sql']) {
    await db.exec(await fs.readFile(path.join(__dirname, '../sql', file), 'utf8'));
  }

  let queue = Promise.resolve();
  function serial(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }
  function as(actor, sql, params = []) {
    return serial(async () => {
      await db.exec('reset role');
      if (actor !== 'owner') {
        await db.query("select set_config('request.jwt.claim.sub',$1,false)", [ACTORS[actor] || (isUuid(actor) ? actor : '')]);
        await db.exec(`set role ${actor === 'anon' ? 'anon' : 'authenticated'}`);
      }
      try { return await db.query(sql, params); }
      finally { await db.exec('reset role'); }
    });
  }

  const requests = [];
  const control = { error: null, afterCommitFailure: false, holdNextWrite: null, beforePropertyDelete: null };
  const propertyFields = ['id','name','address','county_code','uat_code','latitude','longitude','property_type',
    'surface_area','construction_year','purchase_date','purchase_price','description','created_at','updated_at'];
  const inspectionFields = ['id','property_id','inspector_id','inspection_date','technical_condition','observations','created_at','updated_at'];
  const repairFields = ['id','property_id','title','status','priority','created_at'];
  const createDataClient = createDataClientFactory({
    url: 'https://rent-data-fixture.supabase.co', publicKey: 'sb_publishable_fixture',
    fetchImpl: async (input, options) => {
      const url = new URL(input);
      const name = url.pathname.split('/').pop();
      const headers = new Headers(options.headers);
      const token = headers.get('Authorization')?.replace(/^Bearer /, '');
      const actor = resolveToken(token);
      const method = options.method;
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ name, method, actor, body });
      if (control.error) {
        const error = control.error;
        control.error = null;
        return Response.json(error, { status: error.status || 400 });
      }
      try {
        if (url.pathname.includes('/rpc/')) {
          const functions = {
            property_portfolio: ['select public.property_portfolio($1,$2) as result', [body.p_page, body.p_filters]],
            property_rent_history: ['select public.property_rent_history($1,$2) as result', [body.p_property_id, body.p_offset]],
            record_property_rent: ['select public.record_property_rent($1,$2,$3,$4,$5) as result',
              [body.p_property_id, body.p_request_id, body.p_amount, body.p_currency, body.p_effective_from]],
            property_inspection_history: ['select public.property_inspection_history($1,$2) as result', [body.p_property_id, body.p_offset]],
            property_repairs: ['select public.property_repairs($1,$2) as result', [body.p_property_id, body.p_offset]],
            register_property_inspection: ['select public.register_property_inspection($1,$2,$3,$4,$5,$6) as result',
              [body.p_property_id, body.p_request_id, body.p_inspection_date, body.p_technical_condition, body.p_observations, body.p_repair]],
            property_map_locations: ['select coalesce(jsonb_agg(to_jsonb(row)),\'[]\'::jsonb) as result from public.property_map_locations($1) row',
              [body.p_after]],
            property_map_filter_locations: ['select coalesce(jsonb_agg(to_jsonb(row)),\'[]\'::jsonb) as result from public.property_map_filter_locations($1) row',
              [body.p_after]],
            update_property_repair: ['select public.update_property_repair($1,$2,$3,$4,$5,$6) as result',
              [body.p_property_id, body.p_repair_id, body.p_version, body.p_status, body.p_actual_cost, body.p_set_cost]],
            delete_property_with_history: ['select public.delete_property_with_history($1,$2) as result',
              [body.p_property_id, body.p_version]],
          };
          if (!functions[name]) throw new Error('Unsupported fixture function');
          if (name === 'record_property_rent' && control.holdNextWrite) {
            const hold = control.holdNextWrite;
            control.holdNextWrite = null;
            await hold;
          }
          if (name === 'delete_property_with_history' && control.beforePropertyDelete) {
            const hook = control.beforePropertyDelete;
            control.beforePropertyDelete = null;
            await hook();
          }
          const result = await as(actor, ...functions[name]);
          if (['record_property_rent', 'register_property_inspection', 'update_property_repair'].includes(name) && control.afterCommitFailure) {
            control.afterCommitFailure = false;
            return Response.json({ code: 'upstream_failure', message: 'Provider detail must stay private' }, { status: 503 });
          }
          return Response.json(result.rows[0].result);
        }
        if (!['properties', 'rents', 'inspections', 'repairs'].includes(name)) throw new Error('Unsupported fixture table');
        const allowed = name === 'properties' ? propertyFields : name === 'inspections' ? inspectionFields
          : name === 'repairs' ? repairFields : ['id', 'property_id'];
        const params = [];
        const conditions = [];
        for (const [field, filter] of url.searchParams) {
          if (!allowed.includes(field)) continue;
          if (filter.startsWith('eq.') || filter.startsWith('gt.')) {
            params.push(filter.slice(3));
            conditions.push(`"${field}" ${filter.startsWith('eq.') ? '=' : '>'} $${params.length}`);
          }
          if (filter === 'is.null') conditions.push(`"${field}" is null`);
          if (filter.startsWith('in.(') && filter.endsWith(')')) {
            const placeholders = filter.slice(4, -1).split(',').map(value => {
              params.push(value);
              return `$${params.length}`;
            });
            conditions.push(`"${field}" in (${placeholders.join(',')})`);
          }
        }
        const where = conditions.length ? ` where ${conditions.join(' and ')}` : '';
        if (method === 'HEAD') {
          const result = await as(actor, `select count(*)::int as count from public."${name}"${where}`, params);
          return new Response(null, { status: 200, headers: { 'content-range': `*/${result.rows[0].count}` } });
        }
        const columns = (url.searchParams.get('select') || 'id').split(',').map(column => {
          const [field, cast] = column.split('::');
          if (!allowed.includes(field) || (cast && cast !== 'text')) throw new Error('Unsupported fixture projection');
          // Match PostgREST timestamp strings, retaining PostgreSQL microseconds.
          if (['created_at','updated_at','purchase_date','inspection_date'].includes(field)) return `to_jsonb("${field}") as "${field}"`;
          return `"${field}"${cast ? '::text' : ''} as "${field}"`;
        }).join(',');
        let query;
        if (['POST','PATCH'].includes(method) && ['properties','inspections'].includes(name)) {
          const fields = Object.keys(body);
          if (!fields.length || fields.some(field => !allowed.includes(field))) throw new Error('Unsupported fixture mutation');
          const values = fields.map(field => { params.push(body[field]); return `$${params.length}`; });
          query = method === 'POST'
            ? `insert into public."${name}" (${fields.map(field => `"${field}"`).join(',')}) values (${values.join(',')}) returning ${columns}`
            : `update public."${name}" set ${fields.map((field,i) => `"${field}"=${values[i]}`).join(',')}${where} returning ${columns}`;
        }
        else if (method === 'GET') {
          const order = (url.searchParams.get('order') || 'id.asc').split(',').map(term => {
            const [field, direction, nulls] = term.split('.');
            if (!allowed.includes(field) || !['asc','desc'].includes(direction)
              || (nulls && !['nullsfirst','nullslast'].includes(nulls))) throw new Error('Unsupported fixture order');
            const nullOrder = nulls ? (nulls === 'nullsfirst' ? ' nulls first' : ' nulls last') : '';
            return `"${field}" ${direction}${nullOrder}`;
          }).join(',');
          params.push(Number(url.searchParams.get('limit') || 1000), Number(url.searchParams.get('offset') || 0));
          query = `select ${columns} from public."${name}"${where} order by ${order} limit $${params.length-1} offset $${params.length}`;
        } else throw new Error('Unsupported fixture operation');
        const result = await as(actor, query, params);
        if (headers.get('Accept')?.includes('vnd.pgrst.object+json')) {
          if (result.rows.length !== 1) return Response.json({ code: 'PGRST116', details: `The result contains ${result.rows.length} rows` }, { status: 406 });
          return Response.json(result.rows[0]);
        }
        return Response.json(result.rows);
      } catch (error) {
        if (!error.code) throw error;
        return Response.json({ code: error.code, message: error.message }, {
          status: error.code === '42501' ? 403 : ['23503','23505','40001'].includes(error.code) ? 409 : error.code === 'P0002' ? 404 : 400,
        });
      }
    },
  });
  const auth = accountManagement ? await require('./auth-fixture').createTestAuth({ as, actors: ACTORS }) : null;
  const app = createApp({
    ...(auth ? { userService: auth.userService } : {}),
    propertyService: createPropertyService({ createDataClient, deletionEnabled: true }),
    inspectionService: createInspectionService({ createDataClient }),
    rentService: createRentService({ createDataClient }),
    repairService: createRepairService({ createDataClient }),
    verifyToken: async token => {
      const actor = resolveToken(token);
      const userId = ACTORS[actor] || (isUuid(actor) ? actor : null);
      if (!userId) throw unauthorized();
      const { rows } = await as('owner', 'select * from auth.users where id=$1', [userId]);
      if (!rows.length) throw unauthorized();
      const user = rows[0], metadata = user.raw_app_meta_data;
      if (metadata.account_disabled || Date.parse(user.banned_until) > Date.now()) throw forbidden();
      return { userId: user.id, email: user.email, role: metadata.role, displayName: user.raw_user_meta_data.display_name,
        mustChangePassword: metadata.must_change_password === true, accessToken: token };
    },
  });
  const asOfDate = (await as('owner', "select (now() at time zone 'Europe/Bucharest')::date::text as day")).rows[0].day;
  return { app, db, as, asOfDate, actors: ACTORS, propertyId: PROPERTY_ID, requests, control, auth,
    shiftDate: async days => (await as('owner', 'select ($1::date + $2::integer)::text as day', [asOfDate, days])).rows[0].day,
    close: () => db.close() };
}

module.exports = { createRentFixture };
