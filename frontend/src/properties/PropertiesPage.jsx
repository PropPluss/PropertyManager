import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../lib/api'
import { InspectionForm } from '../inspections/InspectionForm'
import { RepairForm } from '../repairs/RepairForm'
import { PropertyForm } from './PropertyForm'
import { PropertyDetails } from './PropertyDetails'
import { PropertiesList } from './PropertiesList'
import './properties.css'

export function PropertiesPage({ role }) {
  const [screen, setScreen] = useState({ kind: 'list' })
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ q: '', county_code: '', uat_code: '', property_type: '', sort: 'created_desc' })
  const [draftFilters, setDraftFilters] = useState(filters)
  const [historyPage, setHistoryPage] = useState(1)
  const [repairPage, setRepairPage] = useState(1)
  const [message, setMessage] = useState('')
  const active = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function list() {
    setMessage('')
    setHistoryPage(1)
    setRepairPage(1)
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
    return <InspectionForm property={screen.property} inspection={screen.inspection}
      onCancel={uncertain => {
        if (uncertain) {
          setHistoryPage(1)
          setRepairPage(1)
        }
        returnToDetails(uncertain ? 'Verifică istoricul inspecțiilor și lista reparațiilor. Salvarea anterioară nu a putut fi confirmată.' : '')
      }}
      onSaved={repair => {
        if (!active.current) return
        if (screen.inspection) {
          returnToDetails('Constatările au fost actualizate.')
        } else {
          setHistoryPage(1)
          if (repair) setRepairPage(1)
          returnToDetails(repair ? 'Inspecția a fost înregistrată și reparația a fost semnalată.' : 'Inspecția a fost înregistrată.')
        }
      }} />
  }
  if (screen.kind === 'repair' && role === 'admin') {
    function returnToDetails(message = '') {
      if (!active.current) return
      setMessage(message)
      setScreen({ kind: 'details', id: screen.property.id })
    }
    return <RepairForm property={screen.property} repair={screen.repair}
      onCancel={uncertain => returnToDetails(uncertain ? 'Verifică lista reparațiilor. Salvarea anterioară nu a putut fi confirmată.' : '')}
      onSaved={() => returnToDetails('Reparația a fost actualizată.')} />
  }
  if (screen.kind === 'details') {
    return <PropertyDetails id={screen.id} role={role} message={message} onBack={list}
      onEdit={property => { setMessage(''); setScreen({ kind: 'edit', property }) }}
      onOpenInspection={(property, inspection) => { setMessage(''); setScreen({ kind: 'inspection', property, inspection }) }}
      onEditRepair={(property, repair) => { setMessage(''); setScreen({ kind: 'repair', property, repair }) }}
      historyPage={historyPage} onHistoryPageChange={setHistoryPage}
      repairPage={repairPage} onRepairPageChange={setRepairPage}
      onDeleted={() => { setHistoryPage(1); setRepairPage(1); setMessage('Proprietatea a fost ștearsă.'); setScreen({ kind: 'list' }) }} />
  }
  return <PropertiesList role={role} page={page} onPageChange={setPage} message={message}
    filters={filters} draftFilters={draftFilters} onDraftChange={setDraftFilters}
    onApplyFilters={values => { setFilters(values); setPage(1) }}
    onCreate={() => { setMessage(''); setScreen({ kind: 'create' }) }}
    onView={id => { setMessage(''); setScreen({ kind: 'details', id }) }} />
}
