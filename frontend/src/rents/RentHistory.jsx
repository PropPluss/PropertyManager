import { formatDate, formatDecimal } from '../properties/property-format'

export function RentHistory({ rents, currentRent, asOfDate }) {
  return (
    <section aria-labelledby="rent-history-title">
      <h3 id="rent-history-title">Istoricul chiriei</h3>
      {rents.length ? (
        <div className="table-scroll">
          <table className="properties-table rent-table" aria-labelledby="rent-history-title">
            <thead><tr><th>Chirie lunară</th><th>Se aplică din</th><th>Stare</th></tr></thead>
            <tbody>{rents.map(rent => {
              const status = rent.id === currentRent?.id ? 'Curentă' : rent.effective_from > asOfDate ? 'Programată' : 'Istoric'
              return (
                <tr key={rent.id}>
                  <td data-label="Chirie lunară"><strong>{formatDecimal(rent.amount)} {rent.currency}</strong></td>
                  <td data-label="Se aplică din"><time dateTime={rent.effective_from}>{formatDate(rent.effective_from)}</time></td>
                  <td data-label="Stare"><span className={`rent-badge ${status === 'Curentă' ? 'rent-badge-current' : status === 'Programată' ? 'rent-badge-scheduled' : ''}`}>{status}</span></td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      ) : <p className="empty-message">Nu există chirii pe această pagină.</p>}
    </section>
  )
}
