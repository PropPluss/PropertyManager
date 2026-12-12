const { createClient } = require('@supabase/supabase-js');
const { ApiError, unauthorized, forbidden, authUnavailable } = require('./errors');

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const SIGNING_ALGORITHMS = new Set(['ES256', 'RS256', 'HS256']);

function authenticationError(error) {
  if (error instanceof ApiError) return error;
  if (error?.name === 'AuthRetryableFetchError' || error?.name === 'AuthUnknownError'
    || error?.status === 429 || error?.status >= 500) {
    return authUnavailable();
  }
  if (['AuthInvalidJwtError', 'DataError', 'OperationError', 'NotSupportedError'].includes(error?.name)
    || (error?.status >= 400 && error?.status < 500)) {
    return unauthorized();
  }
  return authUnavailable();
}

function createTokenVerifier({ url, publicKey, fetchImpl = fetch }) {
  const projectUrl = new URL(url);
  if (!['https:', 'http:'].includes(projectUrl.protocol) || !publicKey?.trim()) {
    throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured.');
  }
  const issuer = `${projectUrl.href.replace(/\/+$/, '')}/auth/v1`;
  const client = createClient(projectUrl.href, publicKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, options = {}) => fetchImpl(input, {
        ...options,
        signal: AbortSignal.any([
          AbortSignal.timeout(5000),
          ...(options.signal ? [options.signal] : []),
        ]),
      }),
    },
  });

  return async function verifyToken(accessToken) {
    if (!TOKEN_PATTERN.test(accessToken)) throw unauthorized();
    let header;
    try {
      header = JSON.parse(Buffer.from(accessToken.split('.')[0], 'base64url').toString('utf8'));
      const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw unauthorized();
    } catch {
      throw unauthorized();
    }
    // The header can reject a token early. Identity is trusted only after verification.
    if (!SIGNING_ALGORITHMS.has(header?.alg)) throw unauthorized();

    let result;
    try {
      result = await client.auth.getClaims(accessToken);
      if (result.error) throw result.error;
    } catch (error) {
      throw authenticationError(error);
    }

    const claims = result.data?.claims;
    const now = Date.now() / 1000;
    const validAudience = claims?.aud === 'authenticated'
      || (Array.isArray(claims?.aud) && claims.aud.includes('authenticated'));
    if (!claims || claims.iss !== issuer || !validAudience
      || typeof claims.sub !== 'string' || !USER_ID_PATTERN.test(claims.sub)
      || !Number.isFinite(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))
      || claims.role !== 'authenticated' || claims.is_anonymous === true) {
      throw unauthorized();
    }

    let user;
    try {
      const { data, error } = await client.auth.getUser(accessToken);
      if (error) throw error;
      user = data.user;
    } catch (error) {
      throw authenticationError(error);
    }
    if (!user || user.id !== claims.sub || user.deleted_at || user.is_anonymous === true) {
      throw unauthorized();
    }
    // Account maintenance must apply even when a previously issued JWT has not expired.
    if (user.app_metadata?.account_disabled === true || Date.parse(user.banned_until) > Date.now()) {
      throw forbidden();
    }

    return {
      userId: claims.sub,
      email: typeof user.email === 'string' ? user.email : null,
      role: user.app_metadata?.role,
      displayName: user.user_metadata?.display_name || '',
      mustChangePassword: user.app_metadata?.must_change_password === true,
      accessToken,
    };
  };
}

module.exports = { createTokenVerifier };
