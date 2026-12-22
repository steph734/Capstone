import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, ChevronDown, Clock, CreditCard, Receipt, ShieldCheck, UserPlus, User, Users, CircleCheck } from 'lucide-react'
import OwnerPageShell from './OwnerPageShell'
import { getOwnerMenuItems } from './ownerSidebarConfig'
import { authFetch } from '../../utils/session'
import { getBranchScope, setBranchScope } from '../../utils/branchScope'
import { Sparkline, RevenueChart, MixDonut, WeekChart } from './dashboard/DashboardWidgets'
import './dashboard/OwnerDashboard.css'
import PaoPanda from '../../components/PaoPanda'

export const peso = (centavos) => `₱${(Number(centavos || 0) / 100).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const longDay = (d = new Date()) => d.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', weekday: 'long', month: 'short', day: 'numeric' })
const shortDay = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
export function ago(iso, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  const days = Math.round(mins / 1440)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

const Pill = ({ delta }) => (delta ? <span className={`od-pill ${delta.tone}`}>{delta.text}</span> : null)

function Attention({ icon: Icon, hot, title, text, button, to }) {
  return (
    <article className={`od-card od-attn${hot ? ' hot' : ''}`}>
      <span className="od-ico"><Icon size={22} aria-hidden="true" /></span>
      <div><h2>{title}</h2><p>{text}</p></div>
      <Link className={`od-btn${hot ? ' primary' : ''}`} to={to}>{button}</Link>
    </article>
  )
}

function Kpi({ tone, icon: Icon, value, label, detail, delta, points, to }) {
  return (
    <Link className={`od-card od-kpi ${tone}`} to={to}>
      <div className="od-kpi-top"><span className="od-ico"><Icon size={22} aria-hidden="true" /></span><Pill delta={delta} /></div>
      <div className="od-kpi-mid"><div><strong>{value}</strong><span>{label}</span></div><Sparkline points={points} /></div>
      <p>{detail}</p>
    </Link>
  )
}

function Panel({ title, subtitle, extra, className = '', children }) {
  return (
    <section className={`od-card od-panel ${className}`} aria-label={title}>
      <header><div><h2>{title}</h2><p>{subtitle}</p></div>{extra}</header>
      {children}
    </section>
  )
}

function Operations({ ops, where }) {
  const pct = ops.expected ? Math.round((ops.clockedIn / ops.expected) * 100) : 0
  const waiting = ops.expected - ops.clockedIn
  return (
    <Panel title="Today's operations" subtitle={`Live status across ${where}`}>
      {ops.sessions.length ? (
        <ul className="od-sessions">
          {ops.sessions.slice(0, 6).map((s) => <li key={s.id}><b>{fmt12(s.start)}</b><span>{s.patient} · {s.service}</span><em>{s.status}</em></li>)}
          {ops.sessions.length > 6 && <li><span>and {ops.sessions.length - 6} more</span></li>}
        </ul>
      ) : (
        <div className="od-empty-day">
          <PaoPanda name="look-right" height={96} />
          <div>
            <strong>No sessions today</strong>
            <p>{ops.next ? <>Next up: <b>{shortDay(ops.next.date)} · {fmt12(ops.next.start)}</b> {ops.next.patient}, {ops.next.service}</> : 'Nothing confirmed ahead yet.'}</p>
          </div>
        </div>
      )}
      <div className="od-clock">
        <div><strong>Staff clocked in</strong><b>{ops.clockedIn} of {ops.expected}</b></div>
        <div className="od-bar" role="progressbar" aria-valuemin={0} aria-valuemax={ops.expected || 1} aria-valuenow={ops.clockedIn} aria-label="Staff clocked in today"><i style={{ width: `${pct}%` }} /></div>
        <p>{ops.expected === 0 ? 'No staff expected today.' : waiting ? `${waiting} not clocked in yet. ` : 'Everyone is in. '}<Link to="/owner/staff">View attendance</Link></p>
      </div>
    </Panel>
  )
}

function Branches({ rows }) {
  const open = (id) => { if (!id) return; setBranchScope(id); window.location.assign(`/owner/dashboard?branch=${id}`) }
  const who = (r) => {
    if (r.state === 'ok') return <span>{r.person}{r.isMain ? ' · Owner' : ''}</span>
    if (r.state === 'unlinked') return <span>—</span>
    return <span className="od-warn">{r.state === 'invited' ? 'Invite pending' : r.state === 'no_owner' ? 'No owner' : 'No manager'}</span>
  }
  return (
    <Panel title="Branches" subtitle="Sales and sessions this month, and each branch's patients" className="od-branches">
      <div className="od-table">
        <table>
          <thead><tr><th scope="col">Branch</th><th scope="col">Owner / Manager</th><th scope="col">Appts</th><th scope="col">Patients</th><th scope="col">Sales</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id || 'rest'} className={r.id ? 'click' : ''} onClick={() => open(r.id)}>
                <th scope="row">{r.id ? <button type="button" onClick={(e) => { e.stopPropagation(); open(r.id) }}>{r.name}</button> : r.name}{r.isMain && <span className="od-main">MAIN</span>}</th>
                <td>{who(r)}</td><td>{r.appointments}</td><td>{r.patients}</td><td className={r.centavos ? 'od-money' : ''}>{peso(r.centavos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

const ACTIVITY_ICON = { payment: CreditCard, patient: UserPlus, booking: CalendarDays }
function Activity({ items, where, wide }) {
  return (
    <Panel title="Recent activity" subtitle={`Latest updates across ${where}`} className={wide ? 'wide' : ''}>
      {items.length === 0 ? <p className="od-none">Nothing has happened here yet.</p> : (
        <ul className="od-activity">
          {items.map((a, i) => {
            const Icon = ACTIVITY_ICON[a.type] || CalendarDays
            const detail = a.type === 'payment' ? `${peso(a.centavos)}${a.detail ? ` (${a.detail})` : ''}` : a.detail
            return <li key={`${a.at}-${i}`}><span className={`od-ico ${a.type}`}><Icon size={19} aria-hidden="true" /></span><p><strong>{a.title}</strong> · {detail}</p><time dateTime={a.at}>{ago(a.at)}</time></li>
          })}
        </ul>
      )}
    </Panel>
  )
}

export default function OwnerDashboard({ user, onLogout, betaTier }) {
  const navigate = useNavigate()
  const isOwner = user?.role !== 'Manager'
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const scope = isOwner ? getBranchScope() : ''

  const load = useCallback(() => {
    setError(''); setLoading(true)
    authFetch('/api/owner/dashboard', { query: isOwner ? { branchId: scope || 'all' } : undefined })
      .then(setData)
      .catch((e) => {
        if (e.status === 404 && scope) { setBranchScope(''); navigate('/owner/dashboard', { replace: true }); window.location.reload(); return }
        setError(e.message)
      })
      .finally(() => setLoading(false))
  }, [isOwner, scope, navigate])
  useEffect(() => { load() }, [load])

  const count = data?.scope.branchCount
  const where = data?.scope.branchName || 'the clinic'
  const overview = !data ? '' : data.scope.branchName ? `Overview of ${data.scope.branchName}` : `Overview of all ${WORDS[count] || count} branches`
  const a = data?.attention
  const k = data?.kpis
  const rev = data?.revenue
  const drop = rev && rev[4]?.centavos > rev[5]?.centavos ? Math.round(((rev[4].centavos - rev[5].centavos) / rev[4].centavos) * 100) : 0

  return (
    <OwnerPageShell user={user} onLogout={onLogout} title="Dashboard" subtitle={[longDay(), overview].filter(Boolean).join(' · ')} icon="" menuItems={getOwnerMenuItems(betaTier)}>
      <div className="od">
        {error && (
          <div className="od-card od-error" role="alert">
            <div><strong>Could not load the dashboard</strong><p>{error}</p></div>
            <button type="button" className="od-btn" onClick={load}>Try again</button>
          </div>
        )}
        {!data ? (loading && (
          <div aria-busy="true" aria-label="Loading the dashboard" className="od-grid">
            {Array.from({ length: 3 }, (_, i) => <div key={`a${i}`} className="od-card od-skel attn" />)}
            {Array.from({ length: 4 }, (_, i) => <div key={`k${i}`} className="od-card od-skel kpi" />)}
            <div className="od-card od-skel big" /><div className="od-card od-skel side" />
          </div>
        )) : (
          <>
            <div className="od-attention">
              {a.payments.count
                ? <Attention icon={ShieldCheck} hot title={`${plural(a.payments.count, 'payment')} to verify`} text={`${peso(a.payments.centavos)} waiting for your check`} button="Review" to="/owner/appointments?filter=payments" />
                : <Attention icon={CircleCheck} title="All caught up" text="No payments waiting to be verified" button="Appointments" to="/owner/appointments" />}
              {a.leave.count
                ? <Attention icon={CalendarDays} title={plural(a.leave.count, 'leave request')} text={isOwner ? 'Waiting for your review' : 'Waiting for the Owner to review'} button={isOwner ? 'Review' : 'View staff'} to="/owner/staff" />
                : <Attention icon={CircleCheck} title="All caught up" text="No leave requests waiting" button="Staff" to="/owner/staff" />}
              {a.attendance.notClockedIn
                ? <Attention icon={Clock} title={`${a.attendance.notClockedIn} staff not clocked in`} text="Attendance for today" button="View" to="/owner/staff" />
                : <Attention icon={CircleCheck} title="All caught up" text={a.attendance.expected ? 'Everyone expected today is in' : 'No staff expected today'} button="Staff" to="/owner/staff" />}
            </div>

            <div className="od-kpis">
              <Kpi tone="green" icon={CalendarDays} value={k.appointments.value} label="Appointments" delta={k.appointments.delta} points={k.appointments.trend} to="/owner/appointments"
                detail={`${k.appointments.today} today · ${k.appointments.confirmed} confirmed · ${k.appointments.pending} pending`} />
              <Kpi tone="blue" icon={User} value={k.patients.value} label="Patients" delta={k.patients.delta} points={k.patients.trend} to="/owner/patients"
                detail={`${k.patients.active} active · ${k.patients.newThisMonth} new this month`} />
              <Kpi tone="purple" icon={Users} value={k.staff.value} label="Staff" delta={k.staff.delta} points={k.staff.trend} to="/owner/staff"
                detail={`${k.staff.inSession} in session · ${k.staff.clockedIn} clocked in today`} />
              <Kpi tone="amber" icon={Receipt} value={peso(k.sales.centavos)} label="Gross sales" delta={k.sales.delta} points={k.sales.trend} to={isOwner ? '/owner/billing' : '/owner/reports'}
                detail={`This month, ${peso(k.sales.lastCentavos)} last month`} />
            </div>

            <div className="od-row wide-left">
              <Panel title="Revenue overview" subtitle="Gross sales, last 6 months"
                extra={drop > 0 && <span className="od-pill down"><ChevronDown size={13} aria-hidden="true" /> {rev[5].label} is {drop}% below {rev[4].label}</span>}>
                <RevenueChart months={rev} format={peso} />
              </Panel>
              <Panel title="Patient mix" subtitle="Roster breakdown by status"><MixDonut mix={data.patientMix} /></Panel>
            </div>

            <div className="od-row halves">
              <Panel title="Weekly appointments" subtitle={`${data.weekly.booked} booked this week${data.weekly.busiest ? ` · busiest day ${data.weekly.busiest}` : ''}`}
                extra={<span className="od-legend"><i className="c" /> Confirmed <i className="p" /> Pending</span>}>
                <WeekChart days={data.weekly.days} />
              </Panel>
              <Operations ops={data.operations} where={where} />
            </div>

            <div className={`od-row ${data.branches ? 'halves' : ''}`}>
              {data.branches && <Branches rows={data.branches} />}
              <Activity items={data.activity} where={data.scope.branchName || 'all branches'} wide={!data.branches} />
            </div>
          </>
        )}
      </div>
    </OwnerPageShell>
  )
}
