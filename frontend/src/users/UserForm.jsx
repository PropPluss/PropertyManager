import { useState } from 'react'

export function UserForm({ user, busy, onSubmit, onCancel }) {
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [email, setEmail] = useState(user?.email || '')

  function submit(event) {
    event.preventDefault()
    onSubmit({ displayName, email })
  }

  return (
    <form className="user-form" onSubmit={submit} aria-busy={busy}>
      <div className="form-field">
        <label htmlFor="inspector-name">Nume</label>
        <input id="inspector-name" required maxLength={120} value={displayName}
          onChange={event => setDisplayName(event.target.value)} disabled={busy} autoComplete="name" />
      </div>
      <div className="form-field">
        <label htmlFor="inspector-email">Email</label>
        <input id="inspector-email" type="email" required maxLength={254} value={email}
          onChange={event => setEmail(event.target.value)} disabled={busy} autoComplete="email" />
      </div>
      <div className="form-actions">
        <button className="primary-button" disabled={busy}>
          {busy ? 'Se salvează…' : user ? 'Salvează modificările' : 'Creează contul'}
        </button>
        <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>Anulează</button>
      </div>
    </form>
  )
}
