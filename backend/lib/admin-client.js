const { createClient } = require('@supabase/supabase-js');

function createAdminClient({ url, secretKey, fetchImpl = fetch }) {
  if (!secretKey?.trim()) return null;
  secretKey = secretKey.trim();

  let isServiceRoleKey = false;
  try {
    const payload = JSON.parse(Buffer.from(secretKey.split('.')[1], 'base64url').toString('utf8'));
    isServiceRoleKey = payload.role === 'service_role';
  } catch {
    // Modern secret keys are opaque rather than JWTs.
  }
  if (!secretKey.startsWith('sb_secret_') && !isServiceRoleKey) {
    throw new Error('SUPABASE_SECRET_KEY must be a server secret or legacy service_role key.');
  }

  return createClient(url, secretKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, options = {}) => fetchImpl(input, {
        ...options,
        signal: AbortSignal.any([
          AbortSignal.timeout(10000),
          ...(options.signal ? [options.signal] : []),
        ]),
      }),
    },
  });
}

module.exports = { createAdminClient };
