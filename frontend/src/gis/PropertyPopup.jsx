import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import { conditionLabels } from '../properties/portfolio-display'
import { formatDate, formatDecimal } from '../properties/property-format'
import { PRIORITIES, STATUSES, repairLabel } from '../repairs/repair-format'

export function PropertyPopup({ propertyId }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const current = result?.attempt === attempt ? result : null

  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/properties/${encodeURIComponent(propertyId)}/map-summary`, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setResult({ attempt, data })
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ attempt, failed: true })
      })
    return () => controller.abort()
  }, [propertyId, attempt])

  if (!current) return <p role="status">Se încarcă detaliile proprietății…</p>
  if (current.failed) {
    return (
      <>
        <p role="alert">Detaliile proprietății nu au putut fi încărcate.</p>
        <button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>Reîncearcă detaliile</button>
      </>
    )
  }

  const { property, condition, lastInspectionDate, latestOpenRepair } = current.data
  const { name, address, property_type, surface_area } = property
  return (
    <article className="gis-property-summary" aria-label="Rezumatul proprietății">
      <h3>{name}</h3>
      <p>{address}</p>
      <dl>
        <dt>Tip</dt><dd>{property_type}</dd>
        {surface_area != null && <><dt>Suprafață</dt><dd>{formatDecimal(surface_area)} m²</dd></>}
        <dt>Stare tehnică</dt><dd>{conditionLabels[condition] ?? conditionLabels.unknown}</dd>
        {lastInspectionDate && <><dt>Ultima inspecție</dt><dd>{formatDate(lastInspectionDate)}</dd></>}
        <dt>Necesită reparații</dt><dd>{latestOpenRepair ? 'Da' : 'Nu'}</dd>
      </dl>
      {latestOpenRepair && (
        <section>
          <h4>Ultima reparație deschisă</h4>
          <p>{latestOpenRepair.title}</p>
          <dl>
            <dt>Stare</dt><dd>{repairLabel(STATUSES, latestOpenRepair.status)}</dd>
            <dt>Prioritate</dt><dd>{repairLabel(PRIORITIES, latestOpenRepair.priority)}</dd>
            {latestOpenRepair.created_at && <><dt>Semnalată la</dt><dd>{formatDate(latestOpenRepair.created_at)}</dd></>}
          </dl>
        </section>
      )}
    </article>
  )
}
