import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth-context'
import { apiRequest } from '../lib/api'
import { PasswordChangeForm } from './PasswordChangeForm'
import { UsersPage } from '../users/UsersPage'
import { PropertiesPage } from '../properties/PropertiesPage'
import { AccountPage } from './AccountPage'
import { AccountIcon } from './AccountIcon'

export function AccountView() {
  const { user, role, signOut, passwordChanged } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [verification, setVerification] = useState(null)
  const [signingOut, setSigningOut] = useState(false)
  const [page, setPage] = useState('account')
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

  const logoutButton = (
    <button className="secondary-button" onClick={handleSignOut} disabled={signingOut}>
      {signingOut ? 'Se deconectează…' : current?.error?.status === 401 ? 'Înapoi la autentificare' : 'Ieși din cont'}
    </button>
  )

  if (!current?.user) {
    return (
      <section className="auth-card" aria-labelledby="account-title">
        <h1 id="account-title">{current?.error?.status === 403 ? 'Acces nepermis' : 'Contul tău'}</h1>
        {!current && <p className="loading-message" role="status">Se verifică accesul…</p>}
        {current?.error && (
          <>
            <p className="error-message" role="alert">{current.error.message}</p>
            {current.error.status !== 401 && (
              <button className="primary-button" onClick={() => setAttempt(attempt + 1)}>Reîncearcă</button>
            )}
          </>
        )}
        {logoutButton}
      </section>
    )
  }

  if (current.user.mustChangePassword) {
    return (
      <section className="auth-card" aria-labelledby="password-title">
        <h1 id="password-title">Schimbă parola temporară</h1>
        <p className="form-introduction">Introdu parola temporară și alege o parolă proprie pentru a continua.</p>
        <PasswordChangeForm onSuccess={passwordChanged} />
        {logoutButton}
      </section>
    )
  }

  return (
    <div className="workspace">
      <aside className="workspace-sidebar">
        <p className="workspace-nav-label">Spațiu de lucru</p>
        <nav aria-label="Navigare principală">
          <button className={page === 'account' ? 'nav-button active' : 'nav-button'} aria-current={page === 'account' ? 'page' : undefined} onClick={() => setPage('account')}><AccountIcon name="profile" />Contul meu</button>
          <button className={page === 'properties' ? 'nav-button active' : 'nav-button'} aria-current={page === 'properties' ? 'page' : undefined} onClick={() => setPage('properties')}><AccountIcon name="properties" />Proprietăți</button>
          {current.user.role === 'admin' && (
            <button className={page === 'users' ? 'nav-button active' : 'nav-button'} aria-current={page === 'users' ? 'page' : undefined} onClick={() => setPage('users')}><AccountIcon name="users" />Inspectori</button>
          )}
        </nav>
        {logoutButton}
      </aside>
      <div className="workspace-main">
        {page === 'properties' && <PropertiesPage role={current.user.role} />}
        {page === 'users' && current.user.role === 'admin' && <UsersPage />}
        {page !== 'properties' && !(page === 'users' && current.user.role === 'admin') && (
          <AccountPage user={current.user} onPasswordChanged={passwordChanged} />
        )}
      </div>
    </div>
  )
}
