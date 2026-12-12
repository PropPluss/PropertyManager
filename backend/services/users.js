const { randomBytes } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { ApiError, forbidden } = require('../lib/errors');

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function userView(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.user_metadata?.display_name || '',
    role: user.app_metadata?.role,
    disabled: user.app_metadata?.account_disabled === true || Date.parse(user.banned_until) > Date.now(),
    mustChangePassword: user.app_metadata?.must_change_password === true,
    createdAt: user.created_at,
    lastSignInAt: user.last_sign_in_at || null,
  };
}

function resultOrThrow({ data, error }, mutation = false, failureMessage) {
  if (!error) return data;
  if (['email_exists', 'user_already_exists'].includes(error.code)) {
    throw new ApiError(409, 'EMAIL_EXISTS', 'Există deja un cont cu această adresă de email.');
  }
  if (error.code === 'user_not_found' || error.status === 404) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Contul nu a fost găsit.');
  }
  if (['weak_password', 'same_password'].includes(error.code)) {
    throw new ApiError(400, 'INVALID_PASSWORD', 'Alege o parolă diferită și mai puternică.');
  }
  const message = mutation
    ? 'Operația nu a putut fi confirmată. Reîncarcă lista înainte de a încerca din nou.'
    : 'Gestionarea utilizatorilor este temporar indisponibilă. Încearcă din nou.';
  throw new ApiError(503, 'USER_SERVICE_UNAVAILABLE', failureMessage || message);
}

function validateFields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !allowed.includes(key))) {
    throw new ApiError(400, 'INVALID_INPUT', 'Datele trimise nu sunt valide.');
  }
}

function contactFields(body) {
  validateFields(body, ['displayName', 'email']);
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!displayName || displayName.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'INVALID_INPUT', 'Completează un nume și o adresă de email valide.');
  }
  return { displayName, email };
}

function createUserService({ adminClient, url, publicKey, fetchImpl = fetch }) {
  const locks = new Map();

  function admin() {
    if (!adminClient) {
      throw new ApiError(503, 'USER_MANAGEMENT_NOT_CONFIGURED', 'Gestionarea utilizatorilor nu este configurată. Contactează administratorul aplicației.');
    }
    return adminClient;
  }

  async function withAccountLock(id, operation) {
    const previous = locks.get(id) || Promise.resolve();
    const result = previous.catch(() => {}).then(operation);
    locks.set(id, result);
    try {
      return await result;
    } finally {
      if (locks.get(id) === result) locks.delete(id);
    }
  }

  async function readInspector(id) {
    if (!USER_ID_PATTERN.test(id)) throw new ApiError(400, 'INVALID_INPUT', 'Identificatorul contului nu este valid.');
    const { user } = resultOrThrow(await admin().auth.admin.getUserById(id));
    if (!user || user.app_metadata?.role !== 'inspector') {
      throw new ApiError(404, 'USER_NOT_FOUND', 'Contul de inspector nu a fost găsit.');
    }
    return user;
  }

  async function list(page) {
    if (!/^[1-9]\d{0,5}$/.test(String(page))) throw new ApiError(400, 'INVALID_INPUT', 'Pagina nu este validă.');
    const data = resultOrThrow(await admin().auth.admin.listUsers({ page: Number(page), perPage: 25 }));
    return {
      users: data.users.filter(user => user.app_metadata?.role === 'inspector').map(userView),
      page: Number(page),
      hasMore: data.lastPage > Number(page) || data.nextPage > Number(page),
    };
  }

  async function create(body) {
    const { displayName, email } = contactFields(body);
    const temporaryPassword = `Pm7!${randomBytes(20).toString('base64url')}`;
    const { user } = resultOrThrow(await admin().auth.admin.createUser({
      email,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: { display_name: displayName },
      app_metadata: { role: 'inspector', account_disabled: false, must_change_password: true },
    }), true);
    return { user: userView(user), credentials: { email, temporaryPassword } };
  }

  async function update(id, body) {
    const { displayName, email } = contactFields(body);
    return withAccountLock(id, async () => {
      await readInspector(id);
      const { user } = resultOrThrow(await admin().auth.admin.updateUserById(id, {
        email, email_confirm: true, user_metadata: { display_name: displayName },
      }), true);
      return { user: userView(user) };
    });
  }

  async function setEnabled(id, body) {
    validateFields(body, ['enabled']);
    if (typeof body.enabled !== 'boolean') throw new ApiError(400, 'INVALID_INPUT', 'Starea contului nu este validă.');
    return withAccountLock(id, async () => {
      await readInspector(id);
      const { user } = resultOrThrow(await admin().auth.admin.updateUserById(id, {
        ban_duration: body.enabled ? 'none' : '876000h',
        app_metadata: { account_disabled: !body.enabled },
      }), true);
      return { user: userView(user) };
    });
  }

  async function resetPassword(id) {
    return withAccountLock(id, async () => {
      await readInspector(id);
      const temporaryPassword = `Pm7!${randomBytes(20).toString('base64url')}`;
      const { user } = resultOrThrow(await admin().auth.admin.updateUserById(id, {
        password: temporaryPassword,
        app_metadata: { must_change_password: true },
      }), true);
      return { user: userView(user), credentials: { email: user.email, temporaryPassword } };
    });
  }

  async function changePassword(auth, body) {
    validateFields(body, ['currentPassword', 'newPassword']);
    const { currentPassword, newPassword } = body;
    if (typeof currentPassword !== 'string' || !currentPassword
      || typeof newPassword !== 'string' || newPassword.length < 8 || currentPassword === newPassword) {
      throw new ApiError(400, 'INVALID_PASSWORD', 'Alege o parolă nouă, diferită, de cel puțin 8 caractere.');
    }
    return withAccountLock(auth.userId, async () => {
      const privileged = admin();
      const loginClient = createClient(url, publicKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: (input, options) => fetchImpl(input, { ...options, signal: AbortSignal.timeout(10000) }) },
      });
      const { data, error } = await loginClient.auth.signInWithPassword({ email: auth.email, password: currentPassword });
      if (error) {
        if (error.name === 'AuthRetryableFetchError' || error.status >= 500 || error.status === 429) {
          throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Verificarea parolei este temporar indisponibilă. Încearcă din nou.');
        }
        throw new ApiError(400, 'CURRENT_PASSWORD_INCORRECT', 'Parola actuală nu este corectă.');
      }
      try {
        if (data.user?.id !== auth.userId) throw forbidden();
        // Password and the mandatory-change flag are updated in the same Auth operation.
        resultOrThrow(await privileged.auth.admin.updateUserById(auth.userId, {
          password: newPassword,
          app_metadata: { must_change_password: false },
        }), true, 'Schimbarea nu a putut fi confirmată. Încearcă să te autentifici folosind parola nouă.');
      } finally {
        await loginClient.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    });
  }

  return { list, create, update, setEnabled, resetPassword, changePassword };
}

module.exports = { createUserService };
