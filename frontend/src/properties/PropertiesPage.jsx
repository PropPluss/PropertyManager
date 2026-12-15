import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { InspectionForm } from '../inspections/InspectionForm'
import { PropertyForm } from './PropertyForm'
import { PropertyDetails } from './PropertyDetails'
import { formatDecimal } from './property-format'
import './properties.css'

function PropertiesList({ role, page, onPageChange, onCreate, onView, message }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const requestKey = `${page}:${revision}`

  useEffect(() => {
    const controller = new AbortController()
    apiRequest(`/api/properties?page=${page}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ requestKey, data })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ requestKey, error })
    })
    return () => controller.abort()
  }, [page, requestKey])

  const current = result?.requestKey === requestKey ? result : null

  return (
    <section className="properties-panel" aria-labelledby="properties-title">
      <div className="page-heading">
        <h1 id="properties-title">Proprietăți</h1>
        {role === 'admin' && <button className="primary-button compact-button" onClick={onCreate}>Adaugă proprietate</button>}
      </div>
      {message && <p className="success-message" role="status">{message}</p>}
      {!current && <p role="status">Se încarcă proprietățile…</p>}
      {current?.error && (
        <>
          <p className="error-message" role="alert">{current.error.message}</p>
          <button className="secondary-button compact-button" onClick={() => setRevision(value => value + 1)}>Reîncearcă</button>
        </>
      )}
      {current?.data && (
        <>
          {current.data.properties.length ? (
            <div className="table-scroll">
              <table className="properties-table">
                <thead><tr><th>Proprietate</th><th>Tip</th><th>Suprafață</th><th>Localizare</th><th>Acțiuni</th></tr></thead>
                <tbody>
                  {current.data.properties.map(property => (
                    <tr key={property.id}>
                      <td data-label="Proprietate"><strong>{property.name}</strong><span className="property-row-address">{property.address}</span></td>
                      <td data-label="Tip">{property.property_type}</td>
                      <td data-label="Suprafață">{formatDecimal(property.surface_area)}{property.surface_area !== null && ' m²'}</td>
                      <td data-label="Localizare"><span>Județ {property.county_code}</span><span className="property-row-address">UAT {property.uat_code}</span></td>
                      <td data-label="Acțiuni"><button className="secondary-button compact-button" onClick={() => onView(property.id)} aria-label={`Vezi detalii pentru ${property.name}`}>Vezi detalii</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="empty-message">Nu există proprietăți pe această pagină.</p>}
          <nav className="pagination" aria-label="Pagini proprietăți">
            <button disabled={page === 1} onClick={() => onPageChange(page - 1)}>Înapoi</button>
            <span>Pagina {page}</span>
            <button disabled={!current.data.hasMore} onClick={() => onPageChange(page + 1)}>Înainte</button>
          </nav>
        </>
      )}
    </section>
  )
}

export function PropertiesPage({ role }) {
  const [screen, setScreen] = useState({ kind: 'list' })
  const [page, setPage] = useState(1)
  const [historyPage, setHistoryPage] = useState(1)
  const [message, setMessage] = useState('')
  const active = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function list() {
    setMessage('')
    setHistoryPage(1)
    setScreen({ kind: 'list' })
  }

  async function save(values) {
    const previous = screen.property
    const { property } = await apiRequest(previous ? `/api/properties/${previous.id}` : '/api/properties', {
      method: previous ? 'PATCH' : 'POST',
      body: values,
      headers: previous ? { 'If-Match': `"${previous.updated_at}"` } : undefined,
    })
    if (active.current) {
      setMessage(previous ? 'Proprietatea a fost actualizată.' : 'Proprietatea a fost adăugată.')
      setScreen({ kind: 'details', id: property.id })
    }
  }

  async function reloadEditor() {
    const { property } = await apiRequest(`/api/properties/${screen.property.id}`)
    if (active.current) setScreen({ kind: 'edit', property })
  }

  if (['create', 'edit'].includes(screen.kind)) {
    return <PropertyForm key={`${screen.property?.id || 'new'}:${screen.property?.updated_at || ''}`}
      property={screen.property} onSave={save} onCancel={list} onReload={reloadEditor} />
  }
  if (screen.kind === 'inspection' && role === 'inspector') {
    function returnToDetails(message = '') {
      if (active.current) {
        setMessage(message)
        setScreen({ kind: 'details', id: screen.property.id })
      }
    }
    return <InspectionForm property={screen.property} inspection={screen.inspection} onCancel={() => returnToDetails()}
      onSaved={() => {
        if (!active.current) return
        if (!screen.inspection) setHistoryPage(1)
        returnToDetails(screen.inspection ? 'Constatările au fost actualizate.' : 'Inspecția a fost înregistrată.')
      }} />
  }
  if (screen.kind === 'details') {
    return <PropertyDetails id={screen.id} role={role} message={message} onBack={list}
      onEdit={property => { setMessage(''); setScreen({ kind: 'edit', property }) }}
      onOpenInspection={(property, inspection) => { setMessage(''); setScreen({ kind: 'inspection', property, inspection }) }}
      historyPage={historyPage} onHistoryPageChange={setHistoryPage}
      onDeleted={() => { setHistoryPage(1); setMessage('Proprietatea a fost ștearsă.'); setScreen({ kind: 'list' }) }} />
  }
  return <PropertiesList role={role} page={page} onPageChange={setPage} message={message}
    onCreate={() => { setMessage(''); setScreen({ kind: 'create' }) }}
    onView={id => { setMessage(''); setScreen({ kind: 'details', id }) }} />
}
