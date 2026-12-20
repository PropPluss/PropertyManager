import { useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDecimal } from '../properties/property-format'
import { PRIORITIES, STATUSES, repairLabel } from './repair-format'

export function RepairForm({ property, repair, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const attempt = useRef(null)
  const previousStatus = repair.status ?? ''
  const previousCost = repair.actual_cost ?? ''
  const legacyStatus = previousStatus && !STATUSES.some(([value]) => value === previousStatus)

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      if (!attempt.current) {
        const values = Object.fromEntries(new FormData(event.currentTarget))
        if (values.status === previousStatus) delete values.status
        if (values.actual_cost === previousCost) delete values.actual_cost
        else values.actual_cost = values.actual_cost.trim().replace(',', '.')
        if (!Object.keys(values).length) {
          onCancel()
          return
        }
        attempt.current = { body: values, headers: { 'If-Match': `"${repair.version}"` } }
      }
      const data = await apiRequest(`/api/properties/${property.id}/repairs/${repair.id}`, {
        method: 'PATCH', ...attempt.current,
      })
      if (!data?.repair?.id) throw new Error('Salvarea nu a putut fi confirmată.')
      onSaved()
    } catch (error) {
      const unconfirmed = !error.status || error.status >= 500
      if (!unconfirmed) attempt.current = null
      setUncertain(unconfirmed)
      setError(error)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function attributes(name) {
    return { id: `repair-${name}`, name,
      'aria-invalid': Boolean(error?.fields?.[name]) || undefined,
      'aria-describedby': error?.fields?.[name] ? `repair-${name}-error` : undefined }
  }

  function fieldError(name) {
    return error?.fields?.[name] && <small className="field-error" id={`repair-${name}-error`}>{error.fields[name]}</small>
  }

  return (
    <section className="properties-panel" aria-labelledby="repair-form-title">
      <div className="page-heading">
        <div>
          <h1 id="repair-form-title">Actualizează reparația</h1>
          <p className="property-address">{property.name} · {property.address}</p>
        </div>
      </div>
      <section className="detail-section description-section">
        <h2>{repair.title}</h2><p>{repair.description}</p>
        <dl className="property-facts">
          <dt>Prioritate</dt><dd>{repairLabel(PRIORITIES, repair.priority)}</dd>
          <dt>Cost estimat</dt><dd>{formatDecimal(repair.estimated_cost)}</dd>
        </dl>
      </section>
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset className="property-fieldset" disabled={busy || uncertain}>
          <div className="property-form-grid">
            <div className="form-field">
              <label htmlFor="repair-status">Stare</label>
              <select {...attributes('status')} defaultValue={previousStatus} required={Boolean(previousStatus)}>
                {!previousStatus && <option value="">Alege starea</option>}
                {legacyStatus && <option value={previousStatus}>{previousStatus}</option>}
                {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>{fieldError('status')}
            </div>
            <div className="form-field">
              <label htmlFor="repair-actual_cost">Cost efectiv (opțional)</label>
              <input {...attributes('actual_cost')} inputMode="decimal" defaultValue={previousCost} maxLength={64} />{fieldError('actual_cost')}
            </div>
          </div>
        </fieldset>
        {error && <p className="error-message" role="alert">{error.message}</p>}
        {uncertain && <p>Verifică lista reparațiilor dacă alegi să închizi formularul.</p>}
        <div className="form-actions">
          <button type="submit" className="primary-button compact-button" disabled={busy}>
            {busy ? 'Se salvează…' : uncertain ? 'Reîncearcă aceeași salvare' : 'Salvează reparația'}
          </button>
          <button type="button" className="secondary-button compact-button" disabled={busy} onClick={() => onCancel(uncertain)}>
            {uncertain ? 'Închide și verifică lista' : 'Anulează'}
          </button>
        </div>
      </form>
    </section>
  )
}
