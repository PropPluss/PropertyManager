const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { SourceTextModule, SyntheticModule, createContext } = require('node:vm');

// Execute the actual browser module; replace only Supabase and browser/network globals.
async function fixture() {
  const state = { session: { user: { id: 'alice' }, access_token: 'old-token' }, calls: [], refreshes: 0 };
  state.refresh = async () => { state.session = { ...state.session, access_token: 'new-token' }; return { error: null }; };
  state.respond = async () => Response.json({ ok: true });
  const context = createContext({ URL, Headers, AbortController, DOMException, TypeError,
    window: { location: { origin: 'http://fixture.test' } },
    fetch: async (url, options) => { state.calls.push({ url, ...options }); return state.respond(url, options); },
  });
  const dependency = new SyntheticModule(['supabase'], function () {
    this.setExport('supabase', { auth: {
      getSession: async () => ({ data: { session: state.session }, error: state.sessionError }),
      refreshSession: async () => { state.refreshes++; return state.refresh(); },
    } });
  }, { context });
  const module = new SourceTextModule(await readFile(path.join(__dirname,'../src/lib/api.js'), 'utf8'), { context });
  await module.link(specifier => { assert.equal(specifier, './supabase'); return dependency; });
  await module.evaluate();
  return { ...module.namespace, state };
}

test('API-01: attaches the current token and safe request options without allowing header override', async () => {
  const { apiRequest, state } = await fixture();
  await apiRequest('/api/properties', { method:'POST', body:{ name:'Test' }, headers:{ Authorization:'Bearer attacker' } });
  const call = state.calls[0];
  assert.equal(call.headers.get('Authorization'), 'Bearer old-token');
  assert.equal(call.headers.get('Content-Type'), 'application/json');
  assert.equal(call.credentials, 'omit'); assert.equal(call.redirect, 'error'); assert.equal(call.cache, 'no-store');
  assert.deepEqual(JSON.parse(call.body), {name:'Test'});
});

test('API-02: rejects destinations that could disclose a token before any fetch', async () => {
  const { apiRequest, state } = await fixture();
  for (const path of ['https://attacker.test/api/users','//attacker.test/api/users','/auth/users','/api/../private','/api/\\attacker']) {
    await assert.rejects(apiRequest(path), { name:'TypeError' });
  }
  assert.equal(state.calls.length,0);
});

test('API-03: concurrent failed GETs share one refresh and retry with the new token', async () => {
  const { apiRequest, state } = await fixture();
  const hold = Promise.withResolvers();
  state.refresh = async () => { await hold.promise; state.session = { ...state.session, access_token:'new-token' }; return { error:null }; };
  const bothOldRequests = Promise.withResolvers();
  let oldRequests=0;
  state.respond = async (_url, options) => {
    if (options.headers.get('Authorization')==='Bearer old-token') {
      if (++oldRequests===2) bothOldRequests.resolve();
      return Response.json({}, {status:401});
    }
    return Response.json({ok:true});
  };
  const pending = Promise.all([apiRequest('/api/properties'),apiRequest('/api/auth/me')]);
  await bothOldRequests.promise;
  // Give both callers the same pending refresh, without a wall-clock sleep.
  await new Promise(resolve=>setImmediate(resolve));
  hold.resolve();
  await pending;
  assert.equal(state.refreshes,1); assert.equal(state.calls.length,4);
});

test('API-04: POST/PATCH/PUT/DELETE are never refreshed or replayed after 401', async () => {
  for (const method of ['POST','PATCH','PUT','DELETE']) {
    const { apiRequest, state } = await fixture();
    state.respond = async()=>Response.json({error:{code:'UNAUTHORIZED',message:'Expired'}},{status:401});
    await assert.rejects(apiRequest('/api/properties',{method,body:{name:'Test'}}),{status:401});
    assert.equal(state.calls.length,1); assert.equal(state.refreshes,0);
  }
});

test('API-05: a GET retries at most once and exposes the final safe error', async () => {
  const { apiRequest, state } = await fixture();
  state.respond=async()=>Response.json({error:{code:'UNAUTHORIZED',message:'Expired'}},{status:401});
  await assert.rejects(apiRequest('/api/properties'),{status:401,code:'UNAUTHORIZED'});
  assert.equal(state.calls.length,2); assert.equal(state.refreshes,1);
});

test('API-06: cancellation before send and during refresh prevents any subsequent fetch', async () => {
  const { apiRequest, state } = await fixture();
  const controller = new AbortController(); controller.abort();
  await assert.rejects(apiRequest('/api/properties',{signal:controller.signal}),{name:'AbortError'});
  assert.equal(state.calls.length,0);
  const another = new AbortController(), started = Promise.withResolvers(), hold = Promise.withResolvers();
  state.respond=async()=>Response.json({},{status:401});
  state.refresh=async()=>{ started.resolve(); await hold.promise; state.session={...state.session,access_token:'new-token'};return {error:null}; };
  const pending=apiRequest('/api/properties',{signal:another.signal});
  await started.promise; another.abort(); hold.resolve();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(state.calls.length,1);
});

test('API-07: account switching or logout during refresh cannot replay a read as another user', async () => {
  for (const replacement of [null,{user:{id:'bob'},access_token:'bob-token'}]) {
    const { apiRequest, state } = await fixture();
    state.respond=async()=>Response.json({},{status:401});
    state.refresh=async()=>{ state.session=replacement;return {error:null}; };
    await assert.rejects(apiRequest('/api/properties'),{status:401});
    assert.equal(state.calls.length,1);
  }
});

test('API-08: session already refreshed by another caller uses it without a second refresh', async () => {
  const { apiRequest, state }=await fixture();
  state.respond=async(_url,options)=>{
    if(options.headers.get('Authorization')==='Bearer old-token') {
      state.session={...state.session,access_token:'elsewhere-token'};
      return Response.json({},{status:401});
    }
    return Response.json({ok:true});
  };
  await apiRequest('/api/properties');
  assert.equal(state.refreshes,0); assert.equal(state.calls.length,2);
  assert.equal(state.calls[1].headers.get('Authorization'),'Bearer elsewhere-token');
});

test('API-09: network/auth outages are distinct from invalid authentication and mutations are not retried', async () => {
  const { apiRequest, state }=await fixture();
  state.respond=async()=>{ throw new TypeError('Network details'); };
  await assert.rejects(apiRequest('/api/properties',{method:'POST',body:{}}),{status:503,code:'API_UNAVAILABLE'});
  assert.equal(state.calls.length,1);
  state.sessionError={name:'AuthRetryableFetchError'};
  await assert.rejects(apiRequest('/api/properties'),{status:503,code:'AUTH_SERVICE_UNAVAILABLE'});
  assert.equal(state.calls.length,1);
});

test('API-10: validation fields survive an API error and a successful 204 has no invented payload', async () => {
  const { apiRequest, state }=await fixture();
  state.respond=async()=>Response.json({error:{code:'INVALID_PROPERTY',message:'Check fields',fields:{name:'Required'}}},{status:400});
  await assert.rejects(apiRequest('/api/properties'),error=>error.status===400&&error.fields.name==='Required');
  state.respond=async()=>new Response(null,{status:204});
  assert.equal(await apiRequest('/api/properties',{method:'DELETE'}),null);
});

test('API-11: failed refresh is not replayed and releases the shared lock for recovery', async () => {
  for (const [error,status] of [[{name:'AuthRetryableFetchError'},503],[{name:'AuthApiError'},401]]) {
    const { apiRequest, state }=await fixture();
    state.respond=async(_url,options)=>options.headers.get('Authorization')==='Bearer old-token'
      ? Response.json({},{status:401}) : Response.json({ok:true});
    state.refresh=async()=>({error});
    await assert.rejects(apiRequest('/api/properties'),{status});
    assert.equal(state.calls.length,1);
    state.refresh=async()=>{state.session={...state.session,access_token:'new-token'};return {error:null};};
    await apiRequest('/api/properties');
    assert.equal(state.refreshes,2); assert.equal(state.calls.length,3);
  }
});

test('API-12: a new account observed after 401 cannot initiate a refresh for the old request',async()=>{
  const { apiRequest, state }=await fixture();
  state.respond=async()=>{state.session={user:{id:'bob'},access_token:'bob-token'};return Response.json({},{status:401});};
  await assert.rejects(apiRequest('/api/properties'),{status:401});
  assert.equal(state.refreshes,0); assert.equal(state.calls.length,1);
});
