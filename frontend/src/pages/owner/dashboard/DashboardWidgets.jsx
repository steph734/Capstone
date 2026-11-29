// Small charts for the dashboard. Each has a text alternative (a visually hidden table or label).

export function Sparkline({ points = [] }) {
  if (points.length < 2) return null
  const max = Math.max(...points)
  const min = Math.min(...points)
  const xy = points.map((v, i) => [(i / (points.length - 1)) * 118 + 2, max === min ? 18 : 33 - ((v - min) / (max - min)) * 29])
  const [lx, ly] = xy[xy.length - 1]
  return (
    <svg className="od-spark" viewBox="0 0 124 36" role="img" aria-label={`Trend over the last ${points.length} points, ${max === min ? 'unchanged' : points.at(-1) >= points[0] ? 'rising' : 'falling'}`}>
      <polyline points={xy.map((p) => p.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="3" fill="currentColor" />
    </svg>
  )
}

// Rounds the axis top up to a friendly number (1, 1.5, 2, 3, 4, 5, 6, 8 x a power of ten).
export function niceMax(value) {
  if (!(value > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * power).find((n) => n >= value)
}
const short = (centavos) => { const p = centavos / 100; return p >= 1000 && p % 100 === 0 ? `₱${p / 1000}k` : `₱${p.toLocaleString('en-PH')}` }

export function RevenueChart({ months, format }) {
  const top = niceMax(Math.max(0, ...months.map((m) => m.centavos / 100))) * 100
  const hasMoney = months.some((m) => m.centavos > 0)
  return (
    <div className="od-chart">
      <div className="od-axis" aria-hidden="true">{[1, 2 / 3, 1 / 3, 0].map((f) => <span key={f}>{hasMoney ? short(Math.round(top * f)) : f === 0 ? '₱0' : ''}</span>)}</div>
      <div className="od-bars" aria-hidden="true">
        {months.map((m) => (
          <div key={m.month} className={`od-col${m.current ? ' now' : ''}`}>
            <div className="od-stack">
              {m.centavos > 0 && <em>{format(m.centavos)}</em>}
              <i className={m.centavos ? '' : 'zero'} style={{ height: m.centavos ? `${(m.centavos / top) * 100}%` : undefined }} />
            </div>
            <span>{m.label}</span>
          </div>
        ))}
      </div>
      <table className="od-sr"><caption>Gross sales by month</caption><tbody>{months.map((m) => <tr key={m.month}><th>{m.label}</th><td>{format(m.centavos)}</td></tr>)}</tbody></table>
    </div>
  )
}

const MIX = [['active', 'Active', '#2f6b58'], ['new', 'New, no sessions', '#3b82f6'], ['inactive', 'Inactive', '#e8a317']]
export function MixDonut({ mix }) {
  const R = 56
  const C = 2 * Math.PI * R
  let offset = 0
  return (
    <div className="od-mix">
      <svg viewBox="0 0 150 150" role="img" aria-label={`${mix.total} patients: ${MIX.map(([k, l]) => `${mix[k]} ${l}`).join(', ')}`}>
        <circle cx="75" cy="75" r={R} fill="none" stroke="#eef3f1" strokeWidth="22" />
        {mix.total > 0 && MIX.map(([key, , color]) => {
          const length = (mix[key] / mix.total) * C
          const arc = <circle key={key} cx="75" cy="75" r={R} fill="none" stroke={color} strokeWidth="22" strokeDasharray={`${Math.max(0, length - 1.5)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 75 75)" />
          offset += length
          return length > 0 ? arc : null
        })}
        <text x="75" y="74" textAnchor="middle" className="od-mix-n">{mix.total}</text>
        <text x="75" y="93" textAnchor="middle" className="od-mix-l">Patients</text>
      </svg>
      <ul>{MIX.map(([key, label, color]) => <li key={key}><i style={{ background: color }} /><span>{label}</span><b>{mix[key]}</b></li>)}</ul>
    </div>
  )
}

export function WeekChart({ days }) {
  const top = Math.max(2, ...days.map((d) => d.confirmed + d.pending))
  const ticks = [top, Math.round(top / 2), 0]
  return (
    <div className="od-chart">
      <div className="od-axis" aria-hidden="true">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
      <div className="od-bars" aria-hidden="true">
        {days.map((d) => (
          <div key={d.date} className={`od-col week${d.isToday ? ' today' : ''}`}>
            <div className="od-stack">
              {d.pending > 0 && <i className="pending" style={{ height: `${(d.pending / top) * 100}%` }} />}
              {d.confirmed > 0 && <i className="confirmed" style={{ height: `${(d.confirmed / top) * 100}%` }} />}
              {!d.pending && !d.confirmed && <i className="zero" />}
            </div>
            <span>{d.label}</span>
          </div>
        ))}
      </div>
      <table className="od-sr"><caption>Appointments this week</caption><tbody>{days.map((d) => <tr key={d.date}><th>{d.label}{d.isToday ? ' (today)' : ''}</th><td>{d.confirmed} confirmed</td><td>{d.pending} pending</td></tr>)}</tbody></table>
    </div>
  )
}
