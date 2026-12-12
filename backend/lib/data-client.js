const { createClient } = require('@supabase/supabase-js');

function createDataClientFactory({ url, publicKey, fetchImpl = fetch }) {
  return function dataClient(accessToken) {
    return createClient(url, publicKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        headers: { Authorization: `Bearer ${accessToken}` },
        fetch: (input, options = {}) => fetchImpl(input, {
          ...options,
          signal: AbortSignal.any([
            AbortSignal.timeout(10000),
            ...(options.signal ? [options.signal] : []),
          ]),
        }),
      },
    });
  };
}

module.exports = { createDataClientFactory };
