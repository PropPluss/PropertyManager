import { useEffect, useRef, useState } from 'react'
import { loadAdministrativeOptions } from './administrative-options.js'
import { SearchableSelect } from './SearchableSelect.jsx'

const PROPERTY_TYPES = ['Apartament', 'Casă', 'Teren', 'Spațiu comercial', 'Birou', 'Hală / depozit', 'Alt tip']

const GROUPS = [
  { title: 'Date generale', fields: [
    { name: 'name', label: 'Denumire', required: true },
    { name: 'property_type', label: 'Tip proprietate', required: true },
    { name: 'address', label: 'Adresă', required: true, wide: true },
    { name: 'description', label: 'Descriere', type: 'textarea', wide: true },
  ] },
  { title: 'Localizare', administrative: true, fields: [
    { name: 'county_code', label: 'Cod județ', required: true },
    { name: 'uat_code', label: 'Cod UAT', required: true },
    { name: 'latitude', label: 'Latitudine', type: 'decimal', required: true, min: -90, max: 90, placeholder: '46.07' },
    { name: 'longitude', label: 'Longitudine', type: 'decimal', required: true, min: -180, max: 180, placeholder: '23.57' },
  ] },
  { title: 'Caracteristici și achiziție', fields: [
    { name: 'surface_area', label: 'Suprafață (m²)', type: 'decimal', min: 0, placeholder: '84.25' },
    { name: 'construction_year', label: 'Anul construcției', type: 'number', min: 1, max: 2147483647, step: 1 },
    { name: 'purchase_date', label: 'Data achiziției', type: 'date' },
    { name: 'purchase_price', label: 'Preț de achiziție', type: 'decimal', min: 0, placeholder: '125000.50' },
  ] },
]

function comparableCode(value) {
  return String(value ?? '').trim().replace(/^0+(?=\d+$)/, '')
}

function prepareValues(values, options, property) {
  const result = { ...values }
  const fields = {}
  for (const name of ['name', 'address', 'property_type', 'county_code', 'uat_code']) {
    if (!values[name].trim()) fields[name] = 'Câmp obligatoriu.'
  }
  if (values.property_type && values.property_type !== property?.property_type
    && !PROPERTY_TYPES.includes(values.property_type)) {
    fields.property_type = 'Alege un tip de proprietate din listă.'
  }
  const countyCode = comparableCode(values.county_code)
  const sameCounty = countyCode === comparableCode(property?.county_code)
  const uats = options.uatsByCounty.get(countyCode)
  if (values.county_code && !sameCounty && !uats) {
    fields.county_code = 'Alege un județ din listă.'
  }
  const sameUat = sameCounty && values.uat_code === String(property?.uat_code ?? '')
  if (values.uat_code && !sameUat && !uats?.some(option => option.value === comparableCode(values.uat_code))) {
    fields.uat_code = 'Alege un UAT din județul selectat.'
  }
  for (const name of ['surface_area', 'purchase_price']) {
    const decimal = values[name].trim().replace(',', '.')
    const zero = /^[+-]?0*(?:\.0*)?$/.test(decimal)
    if (decimal && (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal)
      || (decimal.startsWith('-') && !zero) || (name === 'surface_area' && zero))) {
      fields[name] = name === 'surface_area' ? 'Introdu o suprafață mai mare decât zero.' : 'Introdu un preț nenegativ.'
    }
    result[name] = decimal
  }
  return { values: result, fields }
}

function DecimalInput(attributes) {
  const inputRef = useRef(null)

  useEffect(() => {
    const input = inputRef.current
    let previousValue = input.value
    let pastedText

    // Number inputs can discard a comma before firing the change event.
    function checkSeparator(event) {
      if (event.type === 'paste') pastedText = event.clipboardData?.getData('text')
      if (event.inputType?.startsWith('delete') && !input.value && !input.validity.badInput) {
        input.setCustomValidity('')
      }
      const text = event.type === 'paste' ? pastedText : event.data
      if (text?.includes(',')) {
        event.preventDefault()
        input.setCustomValidity('Rescrie valoarea folosind punctul pentru zecimale.')
        input.reportValidity()
      }
    }

    function checkCorrection(event) {
      const pasted = event.inputType === 'insertFromPaste'
      const inserted = pasted ? pastedText : event.data
      const replaced = input.value === inserted && (pasted || previousValue !== '' || inserted?.includes('.'))
      // Only a completed edit can clear the error. Invalid paste and continued typing cannot.
      if (input.validity.customError && !input.validity.badInput && (!input.value || replaced)) {
        input.setCustomValidity('')
      }
      previousValue = input.value
      pastedText = undefined
    }

    input.addEventListener('beforeinput', checkSeparator)
    input.addEventListener('paste', checkSeparator)
    input.addEventListener('input', checkCorrection)
    return () => {
      input.removeEventListener('beforeinput', checkSeparator)
      input.removeEventListener('paste', checkSeparator)
      input.removeEventListener('input', checkCorrection)
    }
  }, [])

  return (
    <input {...attributes} ref={inputRef} className="property-decimal-input" type="number" step="any" inputMode="decimal"
      onKeyDown={(event) => {
        const input = event.currentTarget
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') event.preventDefault()
        if ((event.key === 'Backspace' || event.key === 'Delete') && !input.value && !input.validity.badInput) {
          input.setCustomValidity('')
        }
      }} />
  )
}

export function PropertyForm({ property, onSave, onCancel, onReload }) {
  const [values, setValues] = useState(() => Object.fromEntries(
    GROUPS.flatMap(group => group.fields).map(field => [field.name, String(property?.[field.name] ?? '')]),
  ))
  const [fields, setFields] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [administrative, setAdministrative] = useState(null)
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const pendingRequest = useRef(false)
  const options = administrative?.options
  const countyCode = comparableCode(values.county_code)

  useEffect(() => {
    let active = true
    loadAdministrativeOptions().then((options) => {
      if (active) setAdministrative({ options })
    }).catch(() => {
      if (active) setAdministrative({ failed: true })
    })
    return () => { active = false }
  }, [optionsAttempt])

  function updateField(name, value) {
    const resetUat = name === 'county_code' && value !== countyCode
    setValues(previous => ({ ...previous, [name]: value, ...(resetUat ? { uat_code: '' } : {}) }))
    setFields(previous => ({ ...previous, [name]: undefined, ...(resetUat ? { uat_code: undefined } : {}) }))
  }

  function renderInput(field, attributes) {
    const onChange = event => updateField(field.name, event.target.value)
    if (field.type === 'textarea') return <textarea {...attributes} onChange={onChange} rows={4} />
    if (field.type === 'decimal') {
      return <DecimalInput {...attributes} onChange={onChange} min={field.min} max={field.max} placeholder={field.placeholder} />
    }

    if (field.name === 'property_type') {
      const savedType = attributes.value === property?.property_type && !PROPERTY_TYPES.includes(attributes.value)
      return (
        <select {...attributes} onChange={onChange}>
          <option value="" disabled>Alege tipul</option>
          {savedType && <option value={attributes.value}>{attributes.value} (valoare salvată)</option>}
          {PROPERTY_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
        </select>
      )
    }
    if (field.name === 'county_code' || field.name === 'uat_code') {
      const countyField = field.name === 'county_code'
      const uats = options?.uatsByCounty.get(countyCode)
      const choices = countyField ? options?.counties : uats
      const code = comparableCode(attributes.value)
      const selectedValue = choices?.some(option => option.value === code) ? code : attributes.value
      return (
        <SearchableSelect
          {...attributes}
          value={selectedValue}
          options={choices ?? []}
          disabled={busy || !choices}
          placeholder={!countyField && !uats ? 'Alege mai întâi județul' : 'Caută după nume sau cod'}
          onChange={value => updateField(field.name, value)}
        />
      )
    }

    return (
      <input {...attributes} onChange={onChange} type={field.type || 'text'}
        min={field.min} max={field.max} step={field.type === 'number' ? field.step || 'any' : undefined} />
    )
  }

  async function submit(event) {
    event.preventDefault()
    if (pendingRequest.current || !options) return
    const prepared = prepareValues(values, options, property)
    setFields(prepared.fields)
    if (Object.keys(prepared.fields).length) return
    pendingRequest.current = true
    setBusy(true)
    setError(null)
    try {
      await onSave(prepared.values)
    } catch (error) {
      setError(error)
      setFields(error.fields || {})
    } finally {
      pendingRequest.current = false
      setBusy(false)
    }
  }

  async function reload() {
    if (pendingRequest.current) return
    pendingRequest.current = true
    setBusy(true)
    try {
      await onReload()
    } catch (error) {
      setError(error)
    } finally {
      pendingRequest.current = false
      setBusy(false)
    }
  }

  return (
    <section className="properties-panel" aria-labelledby="property-form-title">
      <h1 id="property-form-title">{property ? 'Editează proprietatea' : 'Proprietate nouă'}</h1>
      <p className="form-introduction">Câmpurile marcate cu * sunt obligatorii.</p>
      <form onSubmit={submit} aria-busy={busy}>
        {GROUPS.map(group => (
          <fieldset className="property-fieldset" disabled={busy} key={group.title}>
            <legend>{group.title}</legend>
            {group.administrative && !administrative && (
              <p className="loading-message" role="status">Se încarcă lista de județe și UAT-uri…</p>
            )}
            {group.administrative && administrative?.failed && (
              <div className="error-message" role="alert">
                Lista de județe și UAT-uri nu a putut fi încărcată.
                <button className="text-button" type="button" onClick={() => {
                  setAdministrative(null)
                  setOptionsAttempt(value => value + 1)
                }}>Reîncearcă încărcarea</button>
              </div>
            )}
            <div className="property-form-grid">
              {group.fields.map(field => {
                const attributes = {
                  id: `property-${field.name}`,
                  name: field.name,
                  required: field.required,
                  value: values[field.name],
                  'aria-invalid': fields[field.name] ? true : undefined,
                  'aria-describedby': fields[field.name] ? `error-${field.name}` : undefined,
                }
                return (
                  <div className={field.wide ? 'form-field wide-field' : 'form-field'} key={field.name}>
                    <label id={`${attributes.id}-label`} htmlFor={attributes.id}>{field.label}{field.required && ' *'}</label>
                    {renderInput(field, attributes)}
                    {fields[field.name] && <small className="field-error" id={`error-${field.name}`}>{fields[field.name]}</small>}
                  </div>
                )
              })}
            </div>
          </fieldset>
        ))}
        {error && <p className="error-message" role="alert">{error.message}</p>}
        {error?.code === 'PROPERTY_MODIFIED' && (
          <div className="conflict-actions">
            <p>Reîncărcarea înlocuiește modificările nesalvate cu versiunea curentă.</p>
            <button type="button" className="secondary-button compact-button" disabled={busy} onClick={reload}>Reîncarcă datele</button>
          </div>
        )}
        <div className="form-actions">
          <button className="primary-button compact-button" disabled={busy || !options}>{busy ? 'Se salvează…' : 'Salvează proprietatea'}</button>
          <button type="button" className="secondary-button compact-button" disabled={busy} onClick={onCancel}>Anulează</button>
        </div>
      </form>
    </section>
  )
}
