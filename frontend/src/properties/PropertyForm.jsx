import { useRef, useState } from 'react'

const GROUPS = [
  { title: 'Date generale', fields: [
    { name: 'name', label: 'Denumire', required: true },
    { name: 'property_type', label: 'Tip proprietate', required: true },
    { name: 'address', label: 'Adresă', required: true, wide: true },
    { name: 'description', label: 'Descriere', type: 'textarea', wide: true },
  ] },
  { title: 'Localizare', fields: [
    { name: 'county_code', label: 'Cod județ', required: true },
    { name: 'uat_code', label: 'Cod UAT', required: true },
    { name: 'latitude', label: 'Latitudine', type: 'number', required: true, min: -90, max: 90 },
    { name: 'longitude', label: 'Longitudine', type: 'number', required: true, min: -180, max: 180 },
  ] },
  { title: 'Caracteristici și achiziție', fields: [
    { name: 'surface_area', label: 'Suprafață (m²)', decimal: true },
    { name: 'construction_year', label: 'Anul construcției', type: 'number', min: 1, max: 2147483647, step: 1 },
    { name: 'purchase_date', label: 'Data achiziției', type: 'date' },
    { name: 'purchase_price', label: 'Preț de achiziție', decimal: true },
  ] },
]

function prepareValues(values) {
  const result = { ...values }
  const fields = {}
  for (const name of ['name', 'address', 'property_type', 'county_code', 'uat_code']) {
    if (!values[name].trim()) fields[name] = 'Câmp obligatoriu.'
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

export function PropertyForm({ property, onSave, onCancel, onReload }) {
  const [values, setValues] = useState(() => Object.fromEntries(
    GROUPS.flatMap(group => group.fields).map(field => [field.name, String(property?.[field.name] ?? '')]),
  ))
  const [fields, setFields] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const pendingRequest = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (pendingRequest.current) return
    const prepared = prepareValues(values)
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
            <div className="property-form-grid">
              {group.fields.map(field => {
                const attributes = {
                  id: `property-${field.name}`,
                  name: field.name,
                  required: field.required,
                  value: values[field.name],
                  onChange: event => {
                    setValues({ ...values, [field.name]: event.target.value })
                    setFields({ ...fields, [field.name]: undefined })
                  },
                  'aria-invalid': fields[field.name] ? true : undefined,
                  'aria-describedby': fields[field.name] ? `error-${field.name}` : undefined,
                }
                return (
                  <div className={field.wide ? 'form-field wide-field' : 'form-field'} key={field.name}>
                    <label htmlFor={attributes.id}>{field.label}{field.required && ' *'}</label>
                    {field.type === 'textarea' ? <textarea {...attributes} rows={4} /> : (
                      <input {...attributes} type={field.type || 'text'}
                        inputMode={field.decimal ? 'decimal' : undefined}
                        min={field.min} max={field.max} step={field.type === 'number' ? field.step || 'any' : undefined} />
                    )}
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
          <button className="primary-button compact-button" disabled={busy}>{busy ? 'Se salvează…' : 'Salvează proprietatea'}</button>
          <button type="button" className="secondary-button compact-button" disabled={busy} onClick={onCancel}>Anulează</button>
        </div>
      </form>
    </section>
  )
}
