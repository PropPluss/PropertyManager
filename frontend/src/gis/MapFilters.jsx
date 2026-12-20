import { conditionLabels } from '../properties/portfolio-display'

export function MapFilters({ values, options, onChange, onReset }) {
  const activeCount = Object.values(values).filter(Boolean).length
  const enabled = options?.filtersAvailable

  function update(field, event) {
    onChange({ ...values, [field]: event.target.value })
  }

  return (
    <details className="gis-filters" onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return

      event.currentTarget.open = false
      event.currentTarget.querySelector('summary').focus()
    }}>
      <summary>Filtre{activeCount > 0 && ` (${activeCount})`}</summary>
      <fieldset aria-label="Filtrele hărții" className="gis-filter-fields" disabled={!enabled}>
        <label>
          Stare tehnică
          <select value={values.condition} onChange={event => update('condition', event)}>
            <option value="">Toate stările</option>
            {Object.entries(conditionLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          Tip proprietate
          <select value={values.propertyType} onChange={event => update('propertyType', event)}>
            <option value="">Toate tipurile</option>
            {options?.propertyTypes.map(type => <option key={type} value={type}>{type}</option>)}
          </select>
        </label>
        <label>
          Reparații
          <select value={values.repairs} onChange={event => update('repairs', event)}>
            <option value="">Toate proprietățile</option>
            <option value="open">Cu reparații deschise</option>
            <option value="none">Fără reparații deschise</option>
          </select>
        </label>
        {!options && <p role="status">Se încarcă filtrele…</p>}
        {options && !enabled && <p role="status">Filtrele hărții sunt indisponibile.</p>}
        {activeCount > 0 && <button className="text-button" type="button" onClick={onReset}>Resetează filtrele</button>}
      </fieldset>
    </details>
  )
}
