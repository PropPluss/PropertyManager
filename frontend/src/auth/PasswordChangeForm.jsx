import { useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { getAuthErrorMessage } from './auth-errors'

export function PasswordChangeForm({ onSuccess, onCancel, autoFocus = false }) {
  const [password, setPassword] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const pendingRequest = useRef(false)

  async function handleSubmit(event) {
    event.preventDefault()
    if (pendingRequest.current) return
    if (password !== confirmation) {
      setError('Parolele nu coincid.')
      return
    }
    pendingRequest.current = true
    setSubmitting(true)
    setError('')
    try {
      await apiRequest('/api/auth/password', {
        method: 'PUT', body: { currentPassword, newPassword: password },
      })
      setCurrentPassword('')
      setPassword('')
      setConfirmation('')
      await onSuccess()
    } catch (error) {
      setPassword('')
      setCurrentPassword('')
      setConfirmation('')
      setError(error.status ? error.message : getAuthErrorMessage(error, 'Parola nu a putut fi schimbată. Încearcă din nou.'))
    } finally {
      pendingRequest.current = false
      setSubmitting(false)
    }
  }

  return (
    <form className="password-form" onSubmit={handleSubmit} aria-busy={submitting}>
      <div className="form-field">
        <label htmlFor="current-password">Parola actuală</label>
        <input
          id="current-password"
          type="password"
          autoComplete="current-password"
          autoFocus={autoFocus}
          required
          value={currentPassword}
          onChange={event => setCurrentPassword(event.target.value)}
          disabled={submitting}
        />
      </div>
      <div className="form-field">
        <label htmlFor="new-password">Parola nouă</label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={event => setPassword(event.target.value)}
          disabled={submitting}
          aria-describedby="password-requirement"
        />
        <small id="password-requirement">Cel puțin 8 caractere.</small>
      </div>
      <div className="form-field">
        <label htmlFor="confirm-password">Confirmă parola nouă</label>
        <input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={event => setConfirmation(event.target.value)}
          disabled={submitting}
        />
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary-button" disabled={submitting}>
        {submitting ? 'Se salvează…' : 'Salvează parola'}
      </button>
      {onCancel && (
        <button className="text-button" type="button" onClick={onCancel} disabled={submitting}>
          Anulează
        </button>
      )}
    </form>
  )
}
