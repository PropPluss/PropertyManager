import { useRef, useState } from 'react'
import { useAuth } from './auth-context'
import { getAuthErrorMessage } from './auth-errors'

export function LoginForm() {
  const { signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const requestInProgress = useRef(false)

  async function handleSubmit(event) {
    event.preventDefault()
    if (requestInProgress.current) return

    requestInProgress.current = true
    setSubmitting(true)
    setError('')
    try {
      await signIn(email, password)
    } catch (error) {
      setError(getAuthErrorMessage(error, 'Autentificarea nu a reușit. Încearcă din nou.'))
    } finally {
      setPassword('')
      setSubmitting(false)
      requestInProgress.current = false
    }
  }

  return (
    <section className="auth-card" aria-labelledby="login-title">
      <h1 id="login-title">Autentificare</h1>
      <form onSubmit={handleSubmit} aria-busy={submitting}>
        <div className="form-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={submitting}
          />
        </div>
        <div className="form-field">
          <label htmlFor="password">Parolă</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={submitting}
            aria-describedby={error ? 'login-error' : undefined}
          />
        </div>
        {error && <p id="login-error" className="error-message" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={submitting}>
          {submitting ? 'Se verifică…' : 'Intră în cont'}
        </button>
      </form>
    </section>
  )
}
