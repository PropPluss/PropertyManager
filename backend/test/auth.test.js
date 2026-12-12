const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { generateKeyPairSync, sign, verify, createHmac } = require('node:crypto');
const { createApp } = require('../app');
const { createTokenVerifier } = require('../lib/supabase');
const { requireRoles } = require('../middleware/auth');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const INSPECTOR_ID = '22222222-2222-4222-8222-222222222222';
const projectUrl = 'https://property-manager-auth-test.supabase.co';
const signingKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rotatedKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rsaKey = generateKeyPairSync('rsa', { modulusLength: 2048 });

function publicJwk(key, kid, alg = 'ES256') {
  return { ...key.publicKey.export({ format: 'jwk' }), kid, alg, use: 'sig' };
}

function claims(overrides = {}) {
  return {
    iss: `${projectUrl}/auth/v1`,
    aud: 'authenticated',
    sub: ADMIN_ID,
    email: 'admin@example.test',
    role: 'authenticated',
    app_metadata: { role: 'admin' },
    is_anonymous: false,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
}

function token(payload, { key = signingKey, kid = 'first-key', alg = 'ES256' } = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg, kid, typ: 'JWT' })}.${encode(payload)}`;
  const signature = alg === 'HS256'
    ? createHmac('sha256', 'test-only-secret').update(input).digest()
    : sign('sha256', Buffer.from(input), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

test('protected API verifies Supabase tokens and claims', async (t) => {
  let keys = [publicJwk(signingKey, 'first-key'), publicJwk(rsaKey, 'rsa-key', 'RS256')];
  let keyRequests = 0;
  let unavailable = false;
  let accountOverrides = {};
  const acceptedLegacyToken = token(claims(), { alg: 'HS256' });
  const verifyToken = createTokenVerifier({
    url: projectUrl,
    publicKey: 'sb_publishable_test_key',
    fetchImpl: async (input, options) => {
      assert.ok(options.signal);
      const url = new URL(input);
      if (unavailable) throw new DOMException('Timed out', 'TimeoutError');
      if (url.pathname.endsWith('/.well-known/jwks.json')) {
        keyRequests++;
        return Response.json({ keys });
      }
      if (url.pathname.endsWith('/user')) {
        const accessToken = new Headers(options.headers).get('Authorization')?.slice(7);
        const [encodedHeader, encodedPayload, encodedSignature] = accessToken.split('.');
        const header = JSON.parse(Buffer.from(encodedHeader, 'base64url'));
        const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url'));
        const publicKey = header.kid === 'second-key' ? rotatedKey.publicKey
          : header.alg === 'RS256' ? rsaKey.publicKey : signingKey.publicKey;
        const valid = header.alg === 'HS256' ? accessToken === acceptedLegacyToken
          : verify('sha256', Buffer.from(`${encodedHeader}.${encodedPayload}`), {
            key: publicKey, dsaEncoding: 'ieee-p1363',
          }, Buffer.from(encodedSignature, 'base64url'));
        if (valid) {
          return Response.json({ id: payload.sub, email: payload.email, app_metadata: payload.app_metadata, ...accountOverrides });
        }
        return Response.json({ code: 'bad_jwt', msg: 'Rejected' }, {
          status: 401,
          headers: { 'x-supabase-api-version': '2024-01-01' },
        });
      }
      throw new Error('Unexpected upstream request');
    },
  });
  const server = createApp({ verifyToken }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(accessToken, options = {}) {
    const headers = { ...options.headers };
    if (accessToken !== undefined) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(`${baseUrl}/api/auth/me`, { ...options, headers });
  }

  await t.test('health stays public', async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  await t.test('ES256 admin identity is verified and response contains no token', async () => {
    const accessToken = token(claims());
    const response = await request(accessToken);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), {
      user: { id: ADMIN_ID, email: 'admin@example.test', role: 'admin', displayName: '', mustChangePassword: false },
    });
  });

  await t.test('RS256 and legacy HS256 tokens are supported', async () => {
    assert.equal((await request(token(claims(), { key: rsaKey, kid: 'rsa-key', alg: 'RS256' }))).status, 200);
    assert.equal((await request(acceptedLegacyToken)).status, 200);
    const rejectedLegacy = token(claims({ sub: INSPECTOR_ID }), { alg: 'HS256' });
    assert.equal((await request(rejectedLegacy)).status, 401);
  });

  const invalidCases = [
    ['missing token', undefined],
    ['malformed token', 'not-a-token'],
    ['extra token', `${token(claims())} extra`],
    ['expired token', token(claims({ exp: Math.floor(Date.now() / 1000) - 1 }))],
    ['missing expiry', token(claims({ exp: undefined }))],
    ['nonnumeric expiry', token(claims({ exp: '9999999999' }))],
    ['foreign issuer', token(claims({ iss: 'https://other-project.supabase.co/auth/v1' }))],
    ['wrong audience', token(claims({ aud: 'anon' }))],
    ['missing subject', token(claims({ sub: undefined }))],
    ['invalid subject', token(claims({ sub: 'not-a-user-id' }))],
    ['future not-before claim', token(claims({ nbf: Math.floor(Date.now() / 1000) + 3600 }))],
    ['invalid not-before claim', token(claims({ nbf: 'tomorrow' }))],
    ['anonymous user', token(claims({ is_anonymous: true }))],
    ['anonymous API key role', token(claims({ role: 'anon' }))],
    ['service role token', token(claims({ role: 'service_role' }))],
    ['unsupported algorithm', token(claims(), { alg: 'none' })],
    ['different signing key', token(claims(), { key: rotatedKey })],
    ['key/algorithm mismatch', token(claims(), { key: rsaKey, alg: 'RS256' })],
    ['null payload', token(null)],
    ['array payload', token([])],
    ['non-JSON payload', `${Buffer.from('{"alg":"ES256"}').toString('base64url')}.bm90LWpzb24.c2lnbmF0dXJl`],
  ];
  for (const [name, accessToken] of invalidCases) {
    await t.test(`rejects ${name}`, async () => {
      const response = await request(accessToken);
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer');
      assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
    });
  }

  await t.test('modified claims cannot elevate a signed token', async () => {
    const original = token(claims({ app_metadata: { role: 'inspector' } }));
    const parts = original.split('.');
    parts[1] = Buffer.from(JSON.stringify(claims())).toString('base64url');
    assert.equal((await request(parts.join('.'))).status, 401);
  });

  await t.test('role is taken only from verified app_metadata', async () => {
    for (const role of [undefined, 'owner', ['admin'], { name: 'admin' }]) {
      const response = await request(token(claims({
        app_metadata: { role },
        user_metadata: { role: 'admin' },
      })));
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error.code, 'FORBIDDEN');
    }
  });

  await t.test('role and identity stay separate under concurrent requests', async () => {
    const adminToken = token(claims());
    const inspectorToken = token(claims({
      sub: INSPECTOR_ID,
      email: 'inspector@example.test',
      aud: ['authenticated'],
      app_metadata: { role: 'inspector' },
      user_metadata: { role: 'admin' },
    }));
    const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => request(index % 2 ? inspectorToken : adminToken)));
    for (const [index, response] of responses.entries()) {
      const { user } = await response.json();
      assert.equal(user.role, index % 2 ? 'inspector' : 'admin');
      assert.equal(user.id, index % 2 ? INSPECTOR_ID : ADMIN_ID);
    }
  });

  await t.test('duplicate authorization headers are rejected', async () => {
    const status = await new Promise((resolve, reject) => {
      const req = http.request(`${baseUrl}/api/auth/me`, {
        headers: ['Host', new URL(baseUrl).host, 'Authorization', `Bearer ${token(claims())}`, 'Authorization', `Bearer ${token(claims())}`],
      }, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 401);
  });

  await t.test('unsupported auth schemes are rejected and bearer scheme is case-insensitive', async () => {
    assert.equal((await request(undefined, { headers: { Authorization: 'Basic example' } })).status, 401);
    assert.equal((await request(undefined, { headers: { Authorization: `bEaReR ${token(claims())}` } })).status, 200);
    assert.equal((await request(undefined, { headers: { Authorization: `Bearer    ${token(claims())}` } })).status, 200);
  });

  await t.test('unknown API routes require authentication', async () => {
    assert.equal((await fetch(`${baseUrl}/api/unknown`)).status, 401);
    const response = await fetch(`${baseUrl}/api/unknown`, { headers: { Authorization: `Bearer ${token(claims())}` } });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'NOT_FOUND');
  });

  await t.test('cached keys are reused and a rotated key is discovered', async () => {
    const before = keyRequests;
    assert.equal((await request(token(claims()))).status, 200);
    assert.equal(keyRequests, before);
    keys = [...keys, publicJwk(rotatedKey, 'second-key')];
    assert.equal((await request(token(claims(), { key: rotatedKey, kid: 'second-key' }))).status, 200);
    assert.ok(keyRequests > before);
  });

  await t.test('current account role overrides a stale JWT role', async () => {
    accountOverrides = { app_metadata: { role: 'inspector' } };
    const response = await request(token(claims()));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, 'inspector');
    accountOverrides = {};
  });

  await t.test('disabled or deleted accounts cannot use existing JWTs', async () => {
    for (const override of [
      { app_metadata: { role: 'admin', account_disabled: true } },
      { banned_until: new Date(Date.now() + 3600000).toISOString() },
      { deleted_at: new Date().toISOString() },
    ]) {
      accountOverrides = override;
      assert.ok([401, 403].includes((await request(token(claims()))).status));
    }
    accountOverrides = {};
  });

  await t.test('unavailable verification service returns 503 without leaking errors', async () => {
    unavailable = true;
    const response = await request(token(claims(), { kid: 'uncached-key' }));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: {
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Verificarea accesului este temporar indisponibilă. Încearcă din nou.',
      },
    });
    unavailable = false;
  });
});

test('role guards enforce explicit permissions before a handler can run', () => {
  for (const requiredRole of ['admin', 'inspector']) {
    const guard = requireRoles(requiredRole);
    for (const role of ['admin', 'inspector']) {
      let error;
      guard({ auth: { role } }, null, result => { error = result; });
      assert.equal(error?.status, role === requiredRole ? undefined : 403);
    }
    let error;
    guard({}, null, result => { error = result; });
    assert.equal(error.status, 401);
  }
  assert.throws(() => requireRoles());
  assert.throws(() => requireRoles('unknown'));
});
