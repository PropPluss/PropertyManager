import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import { loadAdministrativeOptions } from './administrative-options'
import { formatDecimal } from './property-format'
import { conditionLabels, countyLabel, uatLabel } from './portfolio-display'
import { PropertyDashboard } from './PropertyDashboard'
import { PropertyFilters } from './PropertyFilters'
import './portfolio.css'

export function PropertiesList({ role, page, onPageChange, onCreate, onView, message, filters, draftFilters, onDraftChange, onApplyFilters }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [metadata, setMetadata] = useState(null)
  const [catalogue, setCatalogue] = useState(null)
  const [catalogueError, setCatalogueError] = useState(false)
  const [catalogueRevision, setCatalogueRevision] = useState(0)
  const query = new URLSearchParams({ page, ...filters }).toString()
  const requestKey = `${query}:${revision}`
  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/properties?${query}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) {
        setResult({ requestKey, data })
        setMetadata({ options: data.filterOptions, available: data.portfolioAvailable })
        if (data.page !== page) onPageChange(data.page)
      }
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => controller.abort()
  }, [query, requestKey, page, onPageChange])
  useEffect(() => {
    let active = true
    loadAdministrativeOptions().then(data => { if (active) { setCatalogue(data); setCatalogueError(false) } })
      .catch(() => { if (active) setCatalogueError(true) })
    return () => { active = false }
  }, [catalogueRevision])
  const current = result?.requestKey === requestKey ? result : null
  const data = current?.data
  return <section className="properties-panel" aria-labelledby="properties-title">
    <div className="page-heading"><div><h1 id="properties-title">Proprietăți</h1><p className="property-address">Portofoliul tău, într-o singură privire.</p></div>
      {role === 'admin' && <button className="primary-button compact-button" onClick={onCreate}>Adaugă proprietate</button>}</div>
    {message && <p className="success-message" role="status">{message}</p>}
    {data?.portfolioAvailable && <PropertyDashboard data={data} role={role} catalogue={catalogue} />}
    {data?.portfolioAvailable === false && <p role="status">Indicatorii portofoliului nu sunt disponibili încă. Lista de proprietăți poate fi folosită în continuare.</p>}
    <PropertyFilters values={draftFilters} onChange={onDraftChange} onApply={onApplyFilters} options={metadata?.options}
      catalogue={catalogue} disabled={metadata?.available === false} />
    {catalogueError && <p className="portfolio-caption">Denumirile administrative nu au putut fi încărcate; sunt afișate codurile.
      {' '}<button className="secondary-button compact-button" onClick={() => setCatalogueRevision(value => value + 1)}>Reîncarcă denumirile</button></p>}
    <div className="portfolio-list-heading"><h2>Lista proprietăților{data?.total !== undefined && <span> · {data.total}</span>}</h2>
      <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Actualizează portofoliul</button></div>
    {!current && <p role="status">Se încarcă proprietățile…</p>}
    {current?.error && <><p className="error-message" role="alert">{current.error.message}</p>
      <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Reîncearcă</button></>}
    {data && <>
      {data.properties.length ? <div className="table-scroll"><table className="properties-table portfolio-table">
        <thead><tr><th>Proprietate</th><th>Tip / suprafață</th><th>Localizare</th>{data.portfolioAvailable && <th>Stare tehnică</th>}
          {role === 'admin' && data.portfolioAvailable && <th>Chirie curentă</th>}<th>Acțiuni</th></tr></thead>
        <tbody>{data.properties.map(property => <tr key={property.id}>
          <td data-label="Proprietate"><strong>{property.name}</strong><span className="property-row-address">{property.address}</span></td>
          <td data-label="Tip / suprafață">{property.property_type}<span className="property-row-address">{formatDecimal(property.surface_area)}{property.surface_area !== null && ' m²'}</span></td>
          <td data-label="Localizare">{countyLabel(property.county_code, catalogue)}<span className="property-row-address">{uatLabel(property.uat_code, property.county_code, catalogue)}</span></td>
          {data.portfolioAvailable && <td data-label="Stare tehnică"><span className={`condition-badge condition-${property.technicalCondition}`}>{conditionLabels[property.technicalCondition]}</span></td>}
          {role === 'admin' && data.portfolioAvailable && <td data-label="Chirie curentă">{property.currentRent ? `${formatDecimal(property.currentRent.amount)} ${property.currentRent.currency}` : 'Neconfigurată'}</td>}
          <td data-label="Acțiuni"><button className="secondary-button compact-button" onClick={() => onView(property.id)} aria-label={`Vezi detalii pentru ${property.name}`}>Vezi detalii</button></td>
        </tr>)}</tbody></table></div> : <p className="empty-message">Nicio proprietate nu corespunde filtrelor.</p>}
      <nav className="pagination" aria-label="Pagini proprietăți"><button disabled={data.page === 1} onClick={() => onPageChange(data.page - 1)}>Înapoi</button>
        <span>Pagina {data.page}{data.total !== undefined && ` din ${Math.max(1, Math.ceil(data.total / 20))}`}</span>
        <button disabled={!data.hasMore} onClick={() => onPageChange(data.page + 1)}>Înainte</button></nav>
    </>}
  </section>
}
