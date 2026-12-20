import { useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDate } from '../properties/property-format'
import { PRIORITIES } from '../repairs/repair-format'
import { CONDITIONS } from './inspection-format'

export function InspectionForm({ property, inspection, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false)
  const [reportRepair, setReportRepair] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState(null)
  const pendingRequest = useRef(false)
  const attempt = useRef(null)
  const previousCondition = inspection?.technical_condition ?? ''
  const previousObservations = inspection?.observations ?? ''
  const legacyCondition = previousCondition && !CONDITIONS.some(([value]) => value === previousCondition)

  async function submit(event) {
    event.preventDefault()
    if (pendingRequest.current) return

    let body = Object.fromEntries(new FormData(event.currentTarget))
    if (inspection) {
      if (body.technical_condition === previousCondition) delete body.technical_condition
      if (body.observations === previousObservations.replace(/\r\n?/g, '\n')) delete body.observations
      if (!Object.keys(body).length) {
        onCancel()
        return
      }
    } else if (reportRepair && !attempt.current) {
      const { title, description, priority, estimated_cost, ...findings } = body
      body = { ...findings, repair: { title, description, priority, estimated_cost: estimated_cost.trim().replace(',', '.') } }
    }
    pendingRequest.current = true
    setBusy(true)
    setError(null)
    try {
      const path = `/api/properties/${property.id}/inspections`
      if (inspection) {
        await apiRequest(`${path}/${inspection.id}`, {
          method: 'PATCH', body, headers: { 'If-Match': `"${inspection.updated_at ?? 'unversioned'}"` },
        })
        onSaved()
      } else {
        attempt.current ??= { body, headers: { 'Idempotency-Key': crypto.randomUUID() } }
        const result = await apiRequest(path, { method: 'POST', ...attempt.current })
        if (!result?.inspection?.id || (reportRepair && !result.repair?.id)) {
          throw new Error('Salvarea inspecției nu a putut fi confirmată.')
        }
        onSaved(result.repair)
      }
    } catch (error) {
      if (!inspection) {
        const unconfirmed = !error.status || error.status >= 500
        if (!unconfirmed) attempt.current = null
        setUncertain(unconfirmed)
      }
      setError(error)
    } finally {
      pendingRequest.current = false
      setBusy(false)
    }
  }

  function fieldAttributes(name) {
    const invalid = Boolean(error?.fields?.[name])
    return {
      id: `inspection-${name}`,
      name,
      'aria-invalid': invalid || undefined,
      'aria-describedby': invalid ? `inspection-${name}-error` : undefined,
    }
  }

  function fieldError(name) {
    const message = error?.fields?.[name]
    return message && <small className="field-error" id={`inspection-${name}-error`}>{message}</small>
  }

  return (
    <section className="properties-panel" aria-labelledby="inspection-form-title">
      <div className="page-heading">
        <div>
          <h1 id="inspection-form-title">{inspection ? 'Editează constatările' : 'Inspecție nouă'}</h1>
          <p className="property-address">{property.name} · {property.address}</p>
          {inspection && <p className="property-address">Inspecția din {formatDate(inspection.inspection_date)}</p>}
        </div>
      </div>
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset className="property-fieldset" disabled={busy || uncertain}>
          <div className="property-form-grid">
            {!inspection && (
              <div className="form-field">
                <label htmlFor="inspection-inspection_date">Data inspecției</label>
                <input {...fieldAttributes('inspection_date')} type="date" required />
                {fieldError('inspection_date')}
              </div>
            )}
            <div className="form-field">
              <label htmlFor="inspection-technical_condition">Stare tehnică</label>
              <select {...fieldAttributes('technical_condition')} defaultValue={previousCondition} required={!inspection || Boolean(previousCondition)}>
                <option value="" disabled={!inspection || Boolean(previousCondition)}>Alege starea</option>
                {legacyCondition && <option value={previousCondition}>{previousCondition}</option>}
                {CONDITIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {fieldError('technical_condition')}
            </div>
            <div className="form-field wide-field">
              <label htmlFor="inspection-observations">Observații (opțional)</label>
              <textarea {...fieldAttributes('observations')} defaultValue={previousObservations} rows={4} />
              {fieldError('observations')}
            </div>
            {!inspection && (
              <label className="inspection-repair-toggle wide-field">
                <input type="checkbox" checked={reportRepair} onChange={event => setReportRepair(event.target.checked)} />
                Semnalează o reparație
              </label>
            )}
          </div>
        </fieldset>
        {reportRepair && (
          <fieldset className="property-fieldset" disabled={busy || uncertain}>
            <legend>Detaliile reparației</legend>
            <div className="property-form-grid">
              <div className="form-field wide-field">
                <label htmlFor="inspection-title">Titlu</label>
                <input {...fieldAttributes('title')} required maxLength={200} />
                {fieldError('title')}
              </div>
              <div className="form-field wide-field">
                <label htmlFor="inspection-description">Descrierea problemei</label>
                <textarea {...fieldAttributes('description')} required maxLength={10000} rows={4} />
                {fieldError('description')}
              </div>
              <div className="form-field">
                <label htmlFor="inspection-priority">Prioritate</label>
                <select {...fieldAttributes('priority')} defaultValue="medium" required>
                  {PRIORITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                {fieldError('priority')}
              </div>
              <div className="form-field">
                <label htmlFor="inspection-estimated_cost">Cost estimat (opțional)</label>
                <input {...fieldAttributes('estimated_cost')} inputMode="decimal" maxLength={64} placeholder="250,00" />
                {fieldError('estimated_cost')}
              </div>
            </div>
          </fieldset>
        )}
        {error && <p className="error-message" role="alert">{error.message}</p>}
        <div className="form-actions">
          <button type="submit" className="primary-button compact-button" disabled={busy}>
            {busy ? 'Se salvează…' : uncertain ? 'Reîncearcă aceeași salvare' : 'Salvează inspecția'}
          </button>
          <button type="button" className="secondary-button compact-button" disabled={busy} onClick={() => onCancel(uncertain)}>
            {uncertain ? 'Închide și verifică istoricul' : 'Anulează'}
          </button>
        </div>
      </form>
    </section>
  )
}
