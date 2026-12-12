import { createClient } from '@supabase/supabase-js'

function initializeSupabase() {
  const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
  const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

  try {
    const url = new URL(projectUrl)
    if (!['https:', 'http:'].includes(url.protocol)) {
      throw new Error('Invalid project URL')
    }

    // Both publishable keys and the legacy anon JWT are valid browser keys.
    const isPublishableKey = publicKey?.startsWith('sb_publishable_')
    let isAnonKey = false
    if (publicKey?.split('.').length === 3) {
      const payload = publicKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
      isAnonKey = JSON.parse(atob(payload)).role === 'anon'
    }
    if (!isPublishableKey && !isAnonKey) {
      throw new Error('A public browser key is required')
    }

    return {
      client: createClient(url.href, publicKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      }),
      configurationError: null,
    }
  } catch {
    return {
      client: null,
      configurationError:
        'Conexiunea de autentificare nu este configurată corect. Contactează administratorul aplicației.',
    }
  }
}

export const { client: supabase, configurationError } = initializeSupabase()
