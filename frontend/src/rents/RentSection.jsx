import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDate, formatDecimal } from '../properties/property-format'
import { RentForm } from './RentForm'
import { RentHistory } from './RentHistory'
import './rents.css'

export function RentSection({ propertyId }) {
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [message, setMessage] = useState('')
  const active = useRef(false)
  const requestKey = `${propertyId}:${page}:${revision}`

  useEffect(() => {
    active.current = true
    const controller = new AbortController()
    apiRequest(`/api/properties/${propertyId}/rents?page=${page}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => { active.current = false; controller.abort() }
  }, [page, propertyId, requestKey])

  const current = result?.requestKey === requestKey ? result : null

  async function save(values, key) {
    await apiRequest(`/api/properties/${propertyId}/rents`, {
      method: 'POST', body: values, headers: { 'Idempotency-Key': key },
    })
    if (!active.current) return
    setShowForm(false)
    setPage(1)
    setRevision(value => value + 1)
    setMessage('Valoarea chiriei a fost înregistrată. Istoricul anterior a fost păstrat.')
  }

  function closeForm(unconfirmed) {
    setShowForm(false)
    if (unconfirmed) {
      setPage(1)
      setRevision(value => value + 1)
      setMessage('Verifică istoricul: salvarea anterioară nu a putut fi confirmată.')
    }
  }

  return (
    <section className="detail-section rent-section" aria-labelledby="rent-section-title">
      <div className="page-heading">
        <div><h2 id="rent-section-title">Chirii</h2><p className="rent-introduction">Valori lunare și istoricul modificărilor.</p></div>
        {!showForm && <button className="primary-button compact-button" disabled={!current?.data} onClick={() => { setMessage(''); setShowForm(true) }}>Înregistrează chirie</button>}
      </div>
      {message && <p className="rent-feedback" role="status">{message}</p>}
      {!current && <p role="status">Se încarcă chiriile…</p>}
      {current?.error && (
        <>
          <p className="error-message" role="alert">{current.error.message}</p>
          <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Reîncearcă încărcarea chiriilor</button>
        </>
      )}
      {current?.data && (
        <div className="rent-current" aria-label="Chiria curentă">
          <div>
            <p className="rent-current-label">Chirie curentă · {formatDate(current.data.asOfDate)}</p>
            <p className="rent-current-amount">{current.data.currentRent
              ? <>{formatDecimal(current.data.currentRent.amount)} {current.data.currentRent.currency}<span> / lună</span></>
              : 'Chirie neconfigurată'}</p>
            <p className="rent-current-date">{current.data.currentRent
              ? `Se aplică din ${formatDate(current.data.currentRent.effective_from)}.`
              : 'Nicio valoare nu se aplică la această dată.'}</p>
          </div>
          <button className="text-button" onClick={() => setRevision(value => value + 1)}>Actualizează chiriile</button>
        </div>
      )}
      {showForm && <RentForm asOfDate={result?.data?.asOfDate} currency={result?.data?.currentRent?.currency} onSave={save} onCancel={closeForm} />}
      {current?.data && (
        <>
          <RentHistory {...current.data} />
          {(page > 1 || current.data.hasMore) && <nav className="pagination" aria-label="Pagini istoric chirii">
            <button disabled={page === 1} onClick={() => setPage(value => value - 1)}>Înapoi</button>
            <span>Pagina {page}</span>
            <button disabled={!current.data.hasMore} onClick={() => setPage(value => value + 1)}>Înainte</button>
          </nav>}
        </>
      )}
    </section>
  )
}
