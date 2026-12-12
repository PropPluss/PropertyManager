import { useRef, useState } from 'react'
import { useAuth } from './auth/auth-context'
import { LoginForm } from './auth/LoginForm'
import './App.css'

function AccountView() {
  const { user, role, signOut } = useAuth()
  const [signingOut, setSigningOut] = useState(false)
  const requestInProgress = useRef(false)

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
      <h1 id="account-title">{role ? 'Contul tău' : 'Acces neconfigurat'}</h1>
      <p className="account-email">{user.email}</p>
      {role ? (
        <dl className="account-details">
          <dt>Rol</dt>
          <dd>{role === 'admin' ? 'Administrator' : 'Inspector'}</dd>
        </dl>
      ) : (
        <p className="error-message" role="alert">
          Contul tău nu are un rol valid. Contactează administratorul pentru configurarea accesului.
        </p>
      )}
      <button className="primary-button" onClick={handleSignOut} disabled={signingOut}>
        {signingOut ? 'Se deconectează…' : 'Ieși din cont'}
      </button>
    </section>
  )
}

function AuthContent() {
  const { configurationError, initializing, initializationError, session } = useAuth()

  if (configurationError || initializationError) {
    return (
      <section className="auth-card" aria-labelledby="error-title">
        <h1 id="error-title">Conectare indisponibilă</h1>
        <p className="error-message" role="alert">{configurationError || initializationError}</p>
        <button className="primary-button" onClick={() => window.location.reload()}>
          Reîncearcă
        </button>
      </section>
    )
  }
  if (initializing) {
    return <p className="loading-message" role="status">Se încarcă sesiunea…</p>
  }
  return session ? <AccountView key={session.user.id} /> : <LoginForm />
}

function App() {
  const { signOutError, session } = useAuth()
  return (
    <div className="app-shell">
      <header className="app-header">
        <span className="brand">Prop<span>+</span></span>
        <span className="product-name">Property Manager</span>
      </header>
      <main className="auth-main">
        <div className="auth-content">
          {signOutError && (
            <p className="error-message" role="alert">
              {session
                ? signOutError
                : 'Ai fost deconectat pe acest dispozitiv. Închiderea sesiunii pe server nu a putut fi confirmată.'}
            </p>
          )}
          <AuthContent />
        </div>
      </main>
    </div>
  )
}

export default App
