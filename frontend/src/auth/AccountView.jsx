import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth-context'
import { apiRequest } from '../lib/api'

export function AccountView() {
  const { user, role, signOut } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [verification, setVerification] = useState(null)
  const [signingOut, setSigningOut] = useState(false)
  const requestInProgress = useRef(false)
  const identityKey = `${user.id}:${role}:${attempt}`

  useEffect(() => {
    const controller = new AbortController()
    apiRequest('/api/auth/me', { signal: controller.signal }).then(({ user }) => {
      if (!controller.signal.aborted) setVerification({ identityKey, user })
    }).catch((error) => {
      if (!controller.signal.aborted) setVerification({ identityKey, error })
    })
    return () => controller.abort()
  }, [identityKey])

  // Token refresh keeps the same identity key. This avoids starting another
  // verification/refresh cycle when the API keeps rejecting a renewed token.
  const current = verification?.identityKey === identityKey ? verification : null

  async function handleSignOut() {
    if (requestInProgress.current) return
    requestInProgress.current = true
    setSigningOut(true)
    try {
      await signOut()
    } finally {
      requestInProgress.current = false
      setSigningOut(false)
    }
  }

  return (
    <section className="auth-card" aria-labelledby="account-title">
      <h1 id="account-title">{current?.error?.status === 403 ? 'Acces nepermis' : 'Contul tău'}</h1>
      {!current && <p className="loading-message" role="status">Se verifică accesul…</p>}
      {current?.user && (
        <>
          <p className="account-email">{current.user.email}</p>
          <dl className="account-details">
            <dt>Rol</dt>
            <dd>{current.user.role === 'admin' ? 'Administrator' : 'Inspector'}</dd>
          </dl>
        </>
      )}
      {current?.error && (
        <>
          <p className="error-message" role="alert">{current.error.message}</p>
          {current.error.status !== 401 && (
            <button className="secondary-button" onClick={() => setAttempt(attempt + 1)}>
              Reîncearcă
            </button>
          )}
        </>
      )}
      <button className="primary-button" onClick={handleSignOut} disabled={signingOut}>
        {signingOut ? 'Se deconectează…' : current?.error?.status === 401 ? 'Înapoi la autentificare' : 'Ieși din cont'}
      </button>
    </section>
  )
}
