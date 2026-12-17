import { useEffect, useRef, useState } from 'react'

export function RentForm({ asOfDate, currency, onSave, onCancel }) {
  const [values, setValues] = useState({ amount: '', currency: ['RON', 'EUR'].includes(currency) ? currency : 'RON', effective_from: asOfDate })
  const [fields, setFields] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const attempt = useRef(null)
  const active = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function change(field, value) {
    setValues(previous => ({ ...previous, [field]: value }))
    setFields(previous => ({ ...previous, [field]: undefined }))
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    const body = { ...values, amount: values.amount.trim().replace(',', '.') }
    const amountParts = body.amount.split('.')
    if (!/^\d+(?:\.\d{1,2})?$/.test(body.amount)
      || amountParts[0].replace(/^0+(?=\d)/, '').length > 30) {
      setFields({ amount: 'Introdu o sumă nenegativă cu cel mult două zecimale.' })
      return
    }
    attempt.current ??= { key: crypto.randomUUID(), body }
    pending.current = true
    setBusy(true)
    setError(null)
    setFields({})
    try {
      await onSave(attempt.current.body, attempt.current.key)
    } catch (error) {
      const unconfirmed = !error.status || error.status >= 500
      if (!unconfirmed) attempt.current = null
      if (active.current) {
        setUncertain(unconfirmed)
        setError(error)
        setFields(error.fields || {})
      }
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }

  function attributes(name) {
    return {
      id: `rent-${name}`, name, required: true, disabled: busy || uncertain,
      'aria-invalid': Boolean(fields[name]) || undefined,
      'aria-describedby': [name === 'amount' ? 'rent-amount-help' : '', fields[name] ? `rent-${name}-error` : ''].filter(Boolean).join(' ') || undefined,
    }
  }

  return (
    <form className="rent-form editor-panel" onSubmit={submit} aria-labelledby="rent-form-title" aria-busy={busy}>
      <h3 id="rent-form-title">Înregistrează o valoare nouă</h3>
      <p className="rent-introduction">Valoarea se adaugă în istoric. Pentru o corecție în aceeași zi, înregistrează o valoare nouă cu aceeași dată.</p>
      <div className="rent-form-grid">
        <div className="form-field">
          <label htmlFor="rent-amount">Chirie lunară</label>
          <input {...attributes('amount')} type="text" inputMode="decimal" autoComplete="off" maxLength={64} autoFocus
            value={values.amount} onChange={event => change('amount', event.target.value)} placeholder="2500,00" />
          <small id="rent-amount-help">Maximum două zecimale, fără separatori de mii.</small>
          {fields.amount && <small className="field-error" id="rent-amount-error">{fields.amount}</small>}
        </div>
        <div className="form-field">
          <label htmlFor="rent-currency">Monedă</label>
          <select {...attributes('currency')} value={values.currency} onChange={event => change('currency', event.target.value)}>
            <option value="RON">RON</option><option value="EUR">EUR</option>
          </select>
          {fields.currency && <small className="field-error" id="rent-currency-error">{fields.currency}</small>}
        </div>
        <div className="form-field">
          <label htmlFor="rent-effective_from">Se aplică din</label>
          <input {...attributes('effective_from')} type="date" min="0001-01-01" max="9999-12-31"
            value={values.effective_from} onChange={event => change('effective_from', event.target.value)} />
          {fields.effective_from && <small className="field-error" id="rent-effective_from-error">{fields.effective_from}</small>}
        </div>
      </div>
      {error && <p className="error-message" role="alert">{error.message}</p>}
      {uncertain && <p className="rent-warning">Datele sunt păstrate pentru reîncercarea aceleiași salvări. Dacă închizi formularul, verifică istoricul înainte să înregistrezi din nou.</p>}
      <div className="form-actions">
        <button className="primary-button compact-button" disabled={busy}>{busy ? 'Se salvează…' : uncertain ? 'Reîncearcă aceeași salvare' : 'Salvează chiria'}</button>
        <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => onCancel(uncertain)}>
          {uncertain ? 'Închide și verifică istoricul' : 'Anulează'}
        </button>
      </div>
    </form>
  )
}
