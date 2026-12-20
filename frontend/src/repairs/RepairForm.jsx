import { useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDate, formatDecimal } from '../properties/property-format'
import { PRIORITIES, STATUSES, repairLabel } from './repair-format'

function newRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function RepairForm({ property, inspection, repair, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const attempt = useRef(null)
  const previousStatus = repair?.status ?? ''
  const previousCost = repair?.actual_cost ?? ''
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
        if (repair) {
          if (values.status === previousStatus) delete values.status
          if (values.actual_cost === previousCost) delete values.actual_cost
          else values.actual_cost = values.actual_cost.trim().replace(',', '.')
          if (!Object.keys(values).length) {
            onCancel()
            return
          }
        } else {
          values.estimated_cost = values.estimated_cost.trim().replace(',', '.')
          values.inspection_id = inspection?.id ?? null
        }
        attempt.current = { body: values, headers: repair ? { 'If-Match': `"${repair.version}"` } : { 'Idempotency-Key': newRequestId() } }
      }
      const path = `/api/properties/${property.id}/repairs`
      const data = await apiRequest(repair ? `${path}/${repair.id}` : path, {
        method: repair ? 'PATCH' : 'POST', ...attempt.current,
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
          <h1 id="repair-form-title">{repair ? 'Actualizează reparația' : 'Semnalează reparație'}</h1>
          <p className="property-address">{property.name} · {property.address}</p>
          {inspection && <p className="property-address">Inspecția din {formatDate(inspection.inspection_date)}</p>}
        </div>
      </div>
      {repair && <section className="detail-section description-section">
        <h2>{repair.title}</h2><p>{repair.description}</p>
        <dl className="property-facts">
          <dt>Prioritate</dt><dd>{repairLabel(PRIORITIES, repair.priority)}</dd>
          <dt>Cost estimat</dt><dd>{formatDecimal(repair.estimated_cost)}</dd>
        </dl>
      </section>}
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset className="property-fieldset" disabled={busy || uncertain}>
          <div className="property-form-grid">
            {repair ? <>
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
            </> : <>
              <div className="form-field wide-field">
                <label htmlFor="repair-title">Titlu</label>
                <input {...attributes('title')} required maxLength={200} />{fieldError('title')}
              </div>
              <div className="form-field wide-field">
                <label htmlFor="repair-description">Descrierea problemei</label>
                <textarea {...attributes('description')} required maxLength={10000} rows={4} />{fieldError('description')}
              </div>
              <div className="form-field">
                <label htmlFor="repair-priority">Prioritate</label>
                <select {...attributes('priority')} defaultValue="medium" required>
                  {PRIORITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>{fieldError('priority')}
              </div>
              <div className="form-field">
                <label htmlFor="repair-estimated_cost">Cost estimat (opțional)</label>
                <input {...attributes('estimated_cost')} inputMode="decimal" maxLength={64} placeholder="250,00" />{fieldError('estimated_cost')}
              </div>
            </>}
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
