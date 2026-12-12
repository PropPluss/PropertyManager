const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../app');
const { createUserService } = require('../services/users');
const { forbidden, unauthorized } = require('../lib/errors');
const { createAdminClient } = require('../lib/admin-client');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';

function fixture() {
  const users = new Map([[ADMIN_ID, {
    id: ADMIN_ID, email: 'admin@example.test', password: 'admin-password',
    app_metadata: { role: 'admin' }, user_metadata: { display_name: 'Administrator' },
  }]]);
  const calls = [];
  const adminClient = {
    auth: { admin: {
      listUsers: async () => ({ data: { users: [...users.values()], lastPage: 1 }, error: null }),
      getUserById: async id => users.has(id)
        ? { data: { user: users.get(id) }, error: null }
        : { data: {}, error: { status: 404 } },
      createUser: async attributes => {
        calls.push('create');
        if ([...users.values()].some(user => user.email === attributes.email)) {
          return { data: {}, error: { code: 'email_exists', status: 422 } };
        }
        const user = { id: randomUUID(), ...attributes, created_at: new Date().toISOString() };
        users.set(user.id, user);
        return { data: { user }, error: null };
      },
      updateUserById: async (id, attributes) => {
        calls.push('update');
        const previous = users.get(id);
        const user = {
          ...previous, ...attributes,
          app_metadata: { ...previous.app_metadata, ...attributes.app_metadata },
          user_metadata: { ...previous.user_metadata, ...attributes.user_metadata },
          banned_until: attributes.ban_duration === 'none' ? null : previous.banned_until,
        };
        users.set(id, user);
        return { data: { user }, error: null };
      },
    } },
  };
  const userService = createUserService({
    adminClient, url: 'https://users-test.supabase.co', publicKey: 'sb_publishable_test_key',
    fetchImpl: async (input, options) => {
      if (new URL(input).pathname.endsWith('/logout')) return new Response(null, { status: 204 });
      const { email, password } = JSON.parse(options.body);
      const user = [...users.values()].find(user => user.email === email && user.password === password);
      if (!user) return Response.json({ code: 'invalid_credentials', msg: 'Wrong credentials' }, {
        status: 400, headers: { 'x-supabase-api-version': '2024-01-01' },
      });
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      return Response.json({
        user, token_type: 'bearer', expires_in: 3600, refresh_token: 'fixture-refresh',
        access_token: `${encode({ alg: 'HS256' })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`,
      });
    },
  });
  const app = createApp({
    userService,
    verifyToken: async id => {
      const user = users.get(id);
      if (!user) throw unauthorized();
      if (user.app_metadata.account_disabled) throw forbidden();
      return {
        userId: id, email: user.email, role: user.app_metadata.role,
        displayName: user.user_metadata.display_name,
        mustChangePassword: user.app_metadata.must_change_password === true,
      };
    },
  });
  return { app, users, calls };
}

test('inspector provisioning and employee account lifecycle', async t => {
  const state = fixture();
  const server = state.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, { actor = ADMIN_ID, method = 'GET', body } = {}) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${actor}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  let inspector;
  let firstPassword;

  await t.test('creation assigns inspector and forced-change metadata, returning a unique temporary password', async () => {
    const response = await request('/users', { method: 'POST', body: { displayName: 'Inspector Test', email: 'inspector@example.test' } });
    assert.equal(response.status, 201);
    const data = await response.json();
    inspector = data.user;
    firstPassword = data.credentials.temporaryPassword;
    assert.equal(inspector.role, 'inspector');
    assert.equal(inspector.mustChangePassword, true);
    assert.ok(firstPassword.length >= 24);
    assert.equal(data.user.password, undefined);
    assert.equal(state.users.get(inspector.id).email_confirm, true);
  });

  await t.test('creating an administrator or overriding metadata is rejected', async () => {
    const response = await request('/users', { method: 'POST', body: { displayName: 'Escalation', email: 'other@example.test', role: 'admin' } });
    assert.equal(response.status, 400);
    assert.equal((await request('/users', { method: 'POST', body: { displayName: '', email: 'broken' } })).status, 400);
  });

  await t.test('duplicate email produces a conflict rather than another account', async () => {
    const response = await request('/users', { method: 'POST', body: { displayName: 'Duplicate', email: 'inspector@example.test' } });
    assert.equal(response.status, 409);
    assert.equal(state.users.size, 2);
  });

  await t.test('list hides administrators, passwords, and raw metadata', async () => {
    const response = await request('/users');
    const data = await response.json();
    assert.equal(data.users.length, 1);
    assert.equal(data.users[0].id, inspector.id);
    const serialized = JSON.stringify(data);
    assert.ok(!serialized.includes(firstPassword));
    assert.ok(!serialized.includes('app_metadata'));
    assert.equal((await request('/users?page=0')).status, 400);
  });

  await t.test('first login allows identity/password access and blocks feature routes', async () => {
    const response = await request('/auth/me', { actor: inspector.id });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.mustChangePassword, true);
    const denied = await request('/users', { actor: inspector.id });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, 'PASSWORD_CHANGE_REQUIRED');
  });

  await t.test('password change requires the current password and atomically clears the forced-change flag', async () => {
    const wrong = await request('/auth/password', { actor: inspector.id, method: 'PUT', body: { currentPassword: 'wrong', newPassword: 'personal-password-1' } });
    assert.equal(wrong.status, 400);
    assert.equal(state.users.get(inspector.id).app_metadata.must_change_password, true);
    const response = await request('/auth/password', { actor: inspector.id, method: 'PUT', body: { currentPassword: firstPassword, newPassword: 'personal-password-1' } });
    assert.equal(response.status, 204);
    assert.equal(state.users.get(inspector.id).password, 'personal-password-1');
    assert.equal(state.users.get(inspector.id).app_metadata.must_change_password, false);
    assert.equal(state.users.get(inspector.id).app_metadata.role, 'inspector');
  });

  await t.test('inspector cannot call any user-management operation', async () => {
    const before = state.calls.length;
    for (const [path, method] of [
      ['/users', 'GET'], ['/users', 'POST'], [`/users/${ADMIN_ID}`, 'PATCH'],
      [`/users/${inspector.id}/status`, 'PUT'], [`/users/${inspector.id}/reset-password`, 'POST'], [`/users/${inspector.id}`, 'DELETE'],
    ]) {
      assert.equal((await request(path, { actor: inspector.id, method, body: method === 'POST' ? {} : undefined })).status, 403);
    }
    assert.equal(state.calls.length, before);
  });

  await t.test('admin updates inspector contact data and cannot modify administrator accounts through T7', async () => {
    const response = await request(`/users/${inspector.id}`, { method: 'PATCH', body: { displayName: 'Updated Inspector', email: 'renamed@example.test' } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.email, 'renamed@example.test');
    assert.equal((await request(`/users/${ADMIN_ID}/reset-password`, { method: 'POST' })).status, 404);
    assert.equal((await request(`/users/${ADMIN_ID}`, { method: 'DELETE' })).status, 404);
  });

  await t.test('disablement rejects an already-issued identity and reactivation restores it', async () => {
    assert.equal((await request(`/users/${inspector.id}/status`, { method: 'PUT', body: { enabled: false } })).status, 200);
    assert.equal((await request('/auth/me', { actor: inspector.id })).status, 403);
    assert.equal((await request(`/users/${inspector.id}/status`, { method: 'PUT', body: { enabled: true } })).status, 200);
    assert.equal((await request('/auth/me', { actor: inspector.id })).status, 200);
  });

  await t.test('reset uses a new temporary password and requires replacement again', async () => {
    const response = await request(`/users/${inspector.id}/reset-password`, { method: 'POST' });
    const data = await response.json();
    assert.equal(data.user.mustChangePassword, true);
    assert.notEqual(data.credentials.temporaryPassword, firstPassword);
    assert.equal(state.users.get(inspector.id).password, data.credentials.temporaryPassword);
  });

  await t.test('permanent deletion is unavailable and accounts remain stored', async () => {
    assert.equal((await request(`/users/${inspector.id}`, { method: 'DELETE' })).status, 404);
    assert.equal(state.users.has(inspector.id), true);
  });
});

test('admin client rejects browser keys and handles missing configuration', () => {
  assert.equal(createAdminClient({ url: 'https://example.supabase.co' }), null);
  assert.throws(() => createAdminClient({ url: 'https://example.supabase.co', secretKey: 'sb_publishable_not_secret' }));
});
