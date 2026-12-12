import { useAuth } from './auth/auth-context'
import { LoginForm } from './auth/LoginForm'
import { AccountView } from './auth/AccountView'
import './App.css'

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
  const { signOutError, session, notice } = useAuth()
  return (
    <div className="app-shell">
      <header className="app-header">
        <span className="brand">Prop<span>+</span></span>
        <span className="product-name">Property Manager</span>
      </header>
      <main className="auth-main">
        <div className={session ? 'auth-content signed-in-content' : 'auth-content'}>
          {notice && <p className="success-message auth-notice" role="status">{notice}</p>}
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
