import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { InspectionHistory } from '../inspections/InspectionHistory'
import { RentSection } from '../rents/RentSection'
import { RepairSection } from '../repairs/RepairSection'
import { formatDate, formatDecimal } from './property-format'

export function PropertyDetails({ id, role, message, onBack, onEdit, onDeleted, onOpenInspection, historyPage, onHistoryPageChange,
  onReportRepair, onEditRepair, repairPage, onRepairPageChange }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const pendingRequest = useRef(false)
  const active = useRef(false)
  const requestKey = `${id}:${revision}`

  useEffect(() => {
    active.current = true
    const controller = new AbortController()
    apiRequest(`/api/properties/${id}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, ...data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => { active.current = false; controller.abort() }
  }, [id, requestKey])

  const current = result?.requestKey === requestKey ? result : null

  function reload() {
    setConfirming(false)
    setError(null)
    setRevision(value => value + 1)
  }

  async function remove() {
    if (pendingRequest.current) return
    pendingRequest.current = true
    setBusy(true)
    setError(null)
    try {
      await apiRequest(`/api/properties/${id}`, {
        method: 'DELETE', headers: { 'If-Match': `"${current.property.updated_at}"` },
      })
      if (active.current) onDeleted()
    } catch (error) {
      if (active.current) setError(error)
    } finally {
      pendingRequest.current = false
      if (active.current) setBusy(false)
    }
  }

  return (
    <section className="properties-panel" aria-labelledby="property-details-title">
      <button className="text-button back-button" onClick={onBack} disabled={busy}>Înapoi la proprietăți</button>
      {!current && <p role="status">Se încarcă proprietatea…</p>}
      {current?.error && (
        <>
          <h1 id="property-details-title">Proprietate indisponibilă</h1>
          <p className="error-message" role="alert">{current.error.message}</p>
          <button className="secondary-button compact-button" onClick={reload}>Reîncearcă</button>
        </>
      )}
      {current?.property && (
        <>
          <div className="page-heading">
            <div>
              <h1 id="property-details-title">{current.property.name}</h1>
              <p className="property-address">{current.property.address}</p>
            </div>
            {role === 'admin' && <button className="primary-button compact-button" onClick={() => onEdit(current.property)} disabled={busy}>Editează</button>}
            {role === 'inspector' && (
              <button className="primary-button compact-button" onClick={() => onOpenInspection(current.property)}>Adaugă inspecție</button>
            )}
          </div>
          {message && <p className="success-message" role="status">{message}</p>}
          <div className="property-details-grid">
            <section className="detail-section">
              <h2>Date generale</h2>
              <dl className="property-facts">
                <dt>Tip proprietate</dt><dd>{current.property.property_type}</dd>
                <dt>Suprafață</dt><dd>{formatDecimal(current.property.surface_area)}{current.property.surface_area !== null && ' m²'}</dd>
                <dt>Anul construcției</dt><dd>{current.property.construction_year ?? '—'}</dd>
              </dl>
            </section>
            <section className="detail-section">
              <h2>Localizare</h2>
              <dl className="property-facts">
                <dt>Cod județ</dt><dd>{current.property.county_code}</dd>
                <dt>Cod UAT</dt><dd>{current.property.uat_code}</dd>
                <dt>Latitudine</dt><dd>{current.property.latitude}</dd>
                <dt>Longitudine</dt><dd>{current.property.longitude}</dd>
              </dl>
            </section>
            <section className="detail-section">
              <h2>Achiziție</h2>
              <dl className="property-facts">
                <dt>Data achiziției</dt><dd>{formatDate(current.property.purchase_date)}</dd>
                <dt>Preț de achiziție</dt><dd>{formatDecimal(current.property.purchase_price)}</dd>
              </dl>
            </section>
          </div>
          {current.property.description && (
            <section className="detail-section description-section">
              <h2>Descriere</h2>
              <p>{current.property.description}</p>
            </section>
          )}
          {role === 'admin' && <RentSection key={id} propertyId={id} />}
          <InspectionHistory propertyId={id} page={historyPage} onPageChange={onHistoryPageChange}
            onEdit={inspection => onOpenInspection(current.property, inspection)}
            onReportRepair={role === 'inspector' ? inspection => onReportRepair(current.property, inspection) : undefined} />
          <RepairSection propertyId={id} role={role} page={repairPage} onPageChange={onRepairPageChange}
            onReport={() => onReportRepair(current.property)} onEdit={repair => onEditRepair(current.property, repair)} />
          {role === 'admin' && (
            <div className="property-delete-section">
              {confirming ? (
                <section className="confirmation-panel" aria-labelledby="delete-property-title">
                  <h2 id="delete-property-title">Ștergi această proprietate?</h2>
                  <p>{current.property.name} · {current.property.address}</p>
                  <p>Ștergerea este definitivă și este permisă doar dacă nu există inspecții, reparații sau chirii asociate.</p>
                  {error && <p className="error-message" role="alert">{error.message}</p>}
                  {error?.code === 'PROPERTY_MODIFIED' && <button className="secondary-button" onClick={reload}>Reîncarcă datele</button>}
                  <div className="form-actions">
                    <button className="danger-button compact-button" disabled={busy} onClick={remove}>{busy ? 'Se șterge…' : 'Confirmă ștergerea'}</button>
                    <button className="secondary-button compact-button" disabled={busy} onClick={() => { setConfirming(false); setError(null) }}>Anulează</button>
                  </div>
                </section>
              ) : <button className="danger-outline-button" onClick={() => setConfirming(true)}>Șterge proprietatea</button>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
