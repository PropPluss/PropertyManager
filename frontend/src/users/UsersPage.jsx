import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { UserForm } from './UserForm'

export function UsersPage() {
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [editor, setEditor] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const [credentials, setCredentials] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  const pendingRequest = useRef(false)
  const requestKey = `${page}:${revision}`

  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/users?page=${page}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => controller.abort()
  }, [page, requestKey])

  const current = result?.requestKey === requestKey ? result : null

  async function mutate(path, options, successMessage) {
    if (pendingRequest.current) return
    pendingRequest.current = true
    setBusy(true)
    setError('')
    setMessage('')
    setCredentials(null)
    setCopyMessage('')
    try {
      const data = await apiRequest(path, options)
      setCredentials(data?.credentials || null)
      setMessage(successMessage)
      setEditor(null)
      setConfirmation(null)
      setRevision(value => value + 1)
    } catch (error) {
      setError(error.message)
    } finally {
      pendingRequest.current = false
      setBusy(false)
    }
  }

  function saveUser(body) {
    const user = editor.user
    mutate(user ? `/api/users/${user.id}` : '/api/users', {
      method: user ? 'PATCH' : 'POST', body,
    }, user ? 'Datele contului au fost actualizate.' : 'Contul de inspector a fost creat.')
  }

  function confirmAction() {
    mutate(`/api/users/${confirmation.id}/reset-password`, { method: 'POST' }, 'Parola temporară a fost resetată.')
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(credentials.temporaryPassword)
      setCopyMessage('Parola a fost copiată.')
    } catch {
      setCopyMessage('Selectează și copiază parola afișată.')
    }
  }

  return (
    <section className="users-page" aria-labelledby="users-title">
      <div className="page-heading">
        <h1 id="users-title">Inspectori</h1>
        <button className="primary-button compact-button" disabled={busy} onClick={() => {
          setEditor({ user: null }); setConfirmation(null); setError('')
        }}>Adaugă inspector</button>
      </div>
      {message && <p className="success-message" role="status">{message}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      {credentials && (
        <section className="credentials-panel" aria-labelledby="credentials-title">
          <h2 id="credentials-title">Parola temporară</h2>
          <p>{credentials.email}</p>
          <code>{credentials.temporaryPassword}</code>
          <p>Transmite parola inspectorului. O va schimba la prima autentificare.</p>
          <div className="form-actions">
            <button className="secondary-button" onClick={copyPassword}>Copiază parola</button>
            <button className="text-button" onClick={() => setCredentials(null)}>Am salvat parola</button>
          </div>
          {copyMessage && <p role="status">{copyMessage}</p>}
        </section>
      )}
      {editor && (
        <section className="editor-panel" aria-labelledby="editor-title">
          <h2 id="editor-title">{editor.user ? 'Editează inspectorul' : 'Inspector nou'}</h2>
          <UserForm key={editor.user?.id || 'new'} user={editor.user} busy={busy} onSubmit={saveUser} onCancel={() => setEditor(null)} />
        </section>
      )}
      {confirmation && (
        <section className="confirmation-panel" aria-labelledby="confirmation-title">
          <h2 id="confirmation-title">Resetezi parola?</h2>
          <p>{confirmation.displayName} · {confirmation.email}</p>
          <p>Parola actuală va fi înlocuită cu o parolă temporară nouă.</p>
          <div className="form-actions">
            <button className="primary-button" onClick={confirmAction} disabled={busy}>
              {busy ? 'Se procesează…' : 'Resetează parola'}
            </button>
            <button className="secondary-button" disabled={busy} onClick={() => setConfirmation(null)}>Anulează</button>
          </div>
        </section>
      )}
      {!current && <p role="status">Se încarcă inspectorii…</p>}
      {current?.error && (
        <div>
          <p className="error-message" role="alert">{current.error.message}</p>
          <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Reîncearcă</button>
        </div>
      )}
      {current?.data && (
        <>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Nume</th><th>Email</th><th>Stare</th><th>Acțiuni</th></tr></thead>
              <tbody>
                {current.data.users.map(user => (
                  <tr key={user.id}>
                    <td data-label="Nume">{user.displayName || '—'}</td>
                    <td data-label="Email">{user.email}</td>
                    <td data-label="Stare">{user.disabled ? 'Dezactivat' : user.mustChangePassword ? 'Parolă temporară' : 'Activ'}</td>
                    <td data-label="Acțiuni">
                      <div className="row-actions">
                        <button disabled={busy} onClick={() => { setEditor({ user }); setConfirmation(null) }} aria-label={`Editează ${user.email}`}>Editează</button>
                        <button disabled={busy} onClick={() => { setConfirmation(user); setEditor(null) }} aria-label={`Resetează parola pentru ${user.email}`}>Resetează parola</button>
                        <button disabled={busy} onClick={() => mutate(`/api/users/${user.id}/status`, {
                          method: 'PUT', body: { enabled: user.disabled },
                        }, user.disabled ? 'Contul a fost reactivat.' : 'Contul a fost dezactivat.')} aria-label={`${user.disabled ? 'Reactivează' : 'Dezactivează'} ${user.email}`}>
                          {user.disabled ? 'Reactivează' : 'Dezactivează'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {current.data.users.length === 0 && <p className="empty-message">Nu există inspectori pe această pagină.</p>}
          <nav className="pagination" aria-label="Pagini inspectori">
            <button disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Înapoi</button>
            <span>Pagina {page}</span>
            <button disabled={!current.data.hasMore || busy} onClick={() => setPage(page + 1)}>Înainte</button>
          </nav>
        </>
      )}
    </section>
  )
}
