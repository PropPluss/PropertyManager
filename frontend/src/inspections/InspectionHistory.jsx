import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import { formatDate } from '../properties/property-format'
import { formatCondition } from './inspection-format'

export function InspectionHistory({ propertyId, page, onPageChange, onEdit, onReportRepair }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const requestKey = `${propertyId}:${page}:${revision}`

  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/properties/${propertyId}/inspections?page=${page}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => controller.abort()
  }, [page, propertyId, requestKey])

  const current = result?.requestKey === requestKey ? result : null
  const inspections = current?.data?.inspections
  const hasActions = Boolean(onReportRepair) || inspections?.some(inspection => inspection.canEdit)

  return (
    <section className="detail-section" aria-labelledby="inspection-history-title">
      <h2 id="inspection-history-title">Istoricul inspecțiilor</h2>
      {!current && <p role="status">Se încarcă inspecțiile…</p>}
      {current?.error && (
        <>
          <p className="error-message" role="alert">{current.error.message}</p>
          <button type="button" className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>
            Reîncearcă
          </button>
        </>
      )}
      {inspections?.length > 0 && (
        <div className="table-scroll">
          <table className="properties-table" aria-labelledby="inspection-history-title">
            <thead>
              <tr><th>Data inspecției</th><th>Inspector</th><th>Stare tehnică</th><th>Observații</th>{hasActions && <th>Acțiuni</th>}</tr>
            </thead>
            <tbody>
              {inspections.map(inspection => (
                <tr key={inspection.id}>
                  <td data-label="Data inspecției"><time dateTime={inspection.inspection_date}>{formatDate(inspection.inspection_date)}</time></td>
                  <td data-label="Inspector">{inspection.inspector_name || 'Inspector fără nume'}</td>
                  <td data-label="Stare tehnică">{formatCondition(inspection.technical_condition)}</td>
                  <td data-label="Observații" className="inspection-observations">{inspection.observations || '—'}</td>
                  {hasActions && (
                    <td data-label="Acțiuni">
                      <div className="inspection-actions">
                        {inspection.canEdit && (
                          <button type="button" className="secondary-button compact-button" onClick={() => onEdit(inspection)}
                            aria-label={`Editează inspecția din ${formatDate(inspection.inspection_date)}`}>Editează</button>
                        )}
                        {onReportRepair && (
                          <button type="button" className="secondary-button compact-button" onClick={() => onReportRepair(inspection)}
                            aria-label={`Semnalează reparație pentru inspecția din ${formatDate(inspection.inspection_date)}`}>Semnalează reparație</button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {inspections?.length === 0 && (
        <p className="empty-message">{page === 1 ? 'Această proprietate nu are inspecții.' : 'Nu există inspecții pe această pagină.'}</p>
      )}
      {current?.data && (page > 1 || current.data.hasMore) && (
        <nav className="pagination" aria-label="Pagini istoric inspecții">
          <button type="button" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Înapoi</button>
          <span>Pagina {page}</span>
          <button type="button" disabled={!current.data.hasMore} onClick={() => onPageChange(page + 1)}>Înainte</button>
        </nav>
      )}
    </section>
  )
}
