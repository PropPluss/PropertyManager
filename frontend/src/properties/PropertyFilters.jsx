import { SearchableSelect } from './SearchableSelect'
import { countyLabel, uatLabel, canonicalCode } from './portfolio-display'

export function PropertyFilters({ values, onChange, onApply, options, catalogue, disabled }) {
  const counties = [...new Set([...(catalogue?.counties.map(option => option.value) ?? []), ...(options?.countyCodes ?? [])])]
  const uats = [...new Set([...(catalogue?.uatsByCounty.get(canonicalCode(values.county_code))?.map(option => option.value) ?? []),
    ...(options?.uatCodes.filter(option => option.countyCode === canonicalCode(values.county_code)).map(option => option.code) ?? [])])]
  function update(field, value) {
    onChange({ ...values, [field]: value, ...(field === 'county_code' ? { uat_code: '' } : {}) })
  }
  return <form className="portfolio-filters" onSubmit={event => { event.preventDefault(); onApply(values) }}>
    <fieldset disabled={disabled}>
      <legend>Filtrează portofoliul</legend>
      <div className="portfolio-filter-grid">
        <div className="portfolio-search"><label htmlFor="portfolio-search">Nume sau adresă</label>
          <input id="portfolio-search" type="search" value={values.q} maxLength={200} onChange={event => update('q', event.target.value)} placeholder="Caută în proprietăți…" /></div>
        <div><label id="portfolio-county-label" htmlFor="portfolio-county">Județ</label>
          <SearchableSelect id="portfolio-county" value={values.county_code} disabled={disabled}
            onChange={value => update('county_code', value)} options={[{ value: '', label: 'Toate județele' }, ...counties.map(code => ({ value: code, label: countyLabel(code, catalogue) }))]} /></div>
        <div><label id="portfolio-uat-label" htmlFor="portfolio-uat">UAT</label>
          <SearchableSelect key={values.county_code} id="portfolio-uat" value={values.uat_code} disabled={disabled || !values.county_code}
            onChange={value => update('uat_code', value)} options={[{ value: '', label: 'Toate UAT-urile' }, ...uats.map(code => ({ value: code, label: uatLabel(code, values.county_code, catalogue) }))]} /></div>
        <div><label htmlFor="portfolio-type">Tip proprietate</label><select id="portfolio-type" value={values.property_type} onChange={event => update('property_type', event.target.value)}>
          <option value="">Toate tipurile</option>{options?.propertyTypes.map(type => <option key={type} value={type}>{type}</option>)}</select></div>
        <div><label htmlFor="portfolio-sort">Ordonează după</label><select id="portfolio-sort" value={values.sort} onChange={event => update('sort', event.target.value)}>
          <option value="created_desc">Cele mai noi</option><option value="name_asc">Nume (A–Z)</option></select></div>
      </div>
      <div className="portfolio-filter-actions"><button className="primary-button compact-button" type="submit">Aplică filtrele</button>
        <button className="secondary-button compact-button" type="button" onClick={() => {
          const cleared = { q: '', county_code: '', uat_code: '', property_type: '', sort: 'created_desc' }
          onChange(cleared); onApply(cleared)
        }}>Resetează filtrele</button></div>
    </fieldset>
  </form>
}
