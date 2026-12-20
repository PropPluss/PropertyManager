import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDate, formatDecimal } from '../properties/property-format'
import { STATUSES, PRIORITIES, repairLabel } from './repair-format'
import './repairs.css'

export function RepairSection({ propertyId, role, page, onPageChange, onReport, onEdit }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const requestKey = `${propertyId}:${page}:${revision}`

  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/properties/${propertyId}/repairs?page=${page}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => controller.abort()
  }, [page, propertyId, requestKey])

  const current = result?.requestKey === requestKey ? result : null
  const data = current?.data

  return (
    <section className="detail-section repair-section" aria-labelledby="repair-section-title">
      <div className="page-heading">
        <h2 id="repair-section-title">Reparații</h2>
        {role === 'inspector' && <button className="primary-button compact-button" onClick={onReport}>Semnalează reparație</button>}
      </div>
      {!current && <p role="status">Se încarcă reparațiile…</p>}
      {current?.error && <>
        <p className="error-message" role="alert">{current.error.message}</p>
        <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Reîncearcă încărcarea reparațiilor</button>
      </>}
      {data && <>
        <div className="repair-counts" aria-label="Situația reparațiilor">
          {STATUSES.map(([status, label]) => <span className={`repair-status repair-status-${status}`} key={status}>{label}: <strong>{data.counts[status]}</strong></span>)}
          {data.counts.unknown > 0 && <span className="repair-status">Alte stări: <strong>{data.counts.unknown}</strong></span>}
          <button className="text-button" onClick={() => setRevision(value => value + 1)}>Actualizează lista</button>
        </div>
        {data.repairs.length ? <div className="table-scroll">
          <table className="properties-table" aria-labelledby="repair-section-title">
            <thead><tr><th>Problemă</th><th>Stare</th><th>Costuri</th><th>Date</th>{role === 'admin' && <th>Acțiuni</th>}</tr></thead>
            <tbody>{data.repairs.map(repair => <tr key={repair.id}>
              <td data-label="Problemă"><strong>{repair.title}</strong><p className="repair-description">{repair.description}</p>
                {repair.inspection_id && <span className="property-row-address">Inspecția din {formatDate(repair.inspection_date)}</span>}
              </td>
              <td data-label="Stare"><span className={`repair-status repair-status-${repair.status}`}>{repairLabel(STATUSES, repair.status)}</span>
                <span className="property-row-address">Prioritate {repairLabel(PRIORITIES, repair.priority).toLocaleLowerCase('ro')}</span></td>
              <td data-label="Costuri"><span>Estimat {formatDecimal(repair.estimated_cost)}</span><span className="property-row-address">Efectiv {formatDecimal(repair.actual_cost)}</span></td>
              <td data-label="Date"><span>Semnalată {formatDate(repair.created_at)}</span>{repair.resolved_at && <span className="property-row-address">Rezolvată {formatDate(repair.resolved_at)}</span>}</td>
              {role === 'admin' && <td data-label="Acțiuni"><button className="secondary-button compact-button" onClick={() => onEdit(repair)} aria-label={`Actualizează reparația ${repair.title}`}>Actualizează</button></td>}
            </tr>)}</tbody>
          </table>
        </div> : <p className="empty-message">{page === 1 ? 'Această proprietate nu are reparații semnalate.' : 'Nu există reparații pe această pagină.'}</p>}
        {(page > 1 || data.hasMore) && <nav className="pagination" aria-label="Pagini reparații">
          <button disabled={page === 1} onClick={() => onPageChange(page - 1)}>Înapoi</button><span>Pagina {page}</span>
          <button disabled={!data.hasMore} onClick={() => onPageChange(page + 1)}>Înainte</button>
        </nav>}
      </>}
    </section>
  )
}
