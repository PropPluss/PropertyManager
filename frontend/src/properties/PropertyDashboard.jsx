import { formatDate, formatDecimal } from './property-format'
import { conditionLabels, countyLabel, uatLabel } from './portfolio-display'

function Breakdown({ title, rows }) {
  return <details className="portfolio-breakdown"><summary>{title}</summary>
    <dl>{rows.map(({ label, count }, index) => <div key={index}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    {!rows.length && <p>Nu există rezultate.</p>}</details>
}

export function PropertyDashboard({ data, role, catalogue }) {
  const summary = data.summary
  return <section className="portfolio-dashboard" aria-label="Indicatori portofoliu">
    <p className="portfolio-caption">Indicatori pentru toate proprietățile care corespund filtrelor · {formatDate(data.asOfDate)}</p>
    <div className="portfolio-cards">
      <article className="portfolio-card"><h2>Proprietăți</h2><strong className="portfolio-value">{summary.propertyCount}</strong><p>În portofoliul filtrat</p></article>
      <article className="portfolio-card"><h2>Suprafață cunoscută</h2><strong className="portfolio-value">{formatDecimal(summary.surfaceArea)}{summary.surfaceArea !== null && <small> m²</small>}</strong>
        <p>{summary.propertiesWithSurface} cu suprafață · {summary.propertiesWithoutSurface} fără date</p></article>
      {role === 'admin' && <article className="portfolio-card portfolio-rent-card"><h2>Chirii lunare curente</h2>
        {summary.currentRentTotals.map(total => <strong className="portfolio-value" key={total.currency}>{formatDecimal(total.amount)} <small>{total.currency}</small></strong>)}
        {!summary.currentRentTotals.length && <strong className="portfolio-value">—</strong>}
        <p>{summary.propertiesWithCurrentRent} cu chirie · {summary.propertiesWithoutCurrentRent} fără chirie curentă</p><p>Valori contractuale, la data afișată.</p></article>}
    </div>
    <div className="portfolio-condition"><h2>Starea tehnică</h2><p>Ultima inspecție cu data cel târziu astăzi, pentru fiecare proprietate.</p>
      <div className="portfolio-condition-counts">{Object.entries(conditionLabels).map(([key, label]) => <div className={`condition-count condition-${key}`} key={key}>
        <span>{label}</span><strong>{summary.technicalConditionCounts[key]}</strong></div>)}</div></div>
    <div className="portfolio-breakdowns">
      <Breakdown title="Distribuție pe județe" rows={summary.byCounty.map(row => ({ label: countyLabel(row.code, catalogue), count: row.propertyCount }))} />
      <Breakdown title="Distribuție pe UAT-uri" rows={summary.byUat.map(row => ({ label: `${uatLabel(row.code, row.countyCode, catalogue)} · ${countyLabel(row.countyCode, catalogue)}`, count: row.propertyCount }))} />
      <Breakdown title="Distribuție pe tipuri" rows={summary.byType.map(row => ({ label: row.type, count: row.propertyCount }))} />
    </div>
  </section>
}
