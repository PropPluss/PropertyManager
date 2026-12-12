import { supabase } from './supabase'

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

function authenticationRequired() {
  return new ApiError(401, 'UNAUTHORIZED', 'Sesiunea nu mai este validă. Intră din nou în cont.')
}

async function readSession() {
  if (!supabase) throw authenticationRequired()
  const { data, error } = await supabase.auth.getSession()
  if (error?.name === 'AuthRetryableFetchError') {
    throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Conexiunea nu a reușit. Încearcă din nou.')
  }
  if (error || !data.session) throw authenticationRequired()
  return data.session
}

let refreshPromise = null

async function refreshSession(originalSession) {
  const current = await readSession()
  if (current.user.id !== originalSession.user.id) throw authenticationRequired()
  if (current.access_token !== originalSession.access_token) return current

  // Concurrent 401 responses share a single refresh request.
  if (!refreshPromise) {
    refreshPromise = supabase.auth.refreshSession().finally(() => {
      refreshPromise = null
    })
  }
  const { error } = await refreshPromise
  if (error?.name === 'AuthRetryableFetchError') {
    throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Conexiunea nu a reușit. Încearcă din nou.')
  }
  if (error) throw authenticationRequired()
  const refreshed = await readSession()
  if (refreshed.user.id !== originalSession.user.id) throw authenticationRequired()
  return refreshed
}

export async function apiRequest(path, { method = 'GET', body, headers, signal } = {}) {
  const url = new URL(path, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/') || path.includes('\\')) {
    throw new TypeError('Authenticated API requests must use a same-origin /api/ path.')
  }
  const requestMethod = method.toUpperCase()
  const session = await readSession()
  signal?.throwIfAborted()

  async function send(accessToken) {
    const requestHeaders = new Headers(headers)
    requestHeaders.set('Authorization', `Bearer ${accessToken}`)
    requestHeaders.set('Accept', 'application/json')
    if (body !== undefined) requestHeaders.set('Content-Type', 'application/json')
    try {
      return await fetch(url, {
        method: requestMethod,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal,
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ApiError(503, 'API_UNAVAILABLE', 'Conexiunea cu aplicația nu a reușit. Încearcă din nou.')
    }
  }

  let response = await send(session.access_token)
  if (response.status === 401 && ['GET', 'HEAD'].includes(requestMethod)) {
    signal?.throwIfAborted()
    const refreshed = await refreshSession(session)
    signal?.throwIfAborted()
    response = await send(refreshed.access_token)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code || 'API_ERROR',
      data?.error?.message || 'Cererea nu a putut fi procesată. Încearcă din nou.',
      data?.error?.fields,
    )
  }
  return data
}
