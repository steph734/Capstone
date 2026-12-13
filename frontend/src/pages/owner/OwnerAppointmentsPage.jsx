import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import useDialogA11y from '../../components/payments/useDialogA11y'
import OwnerPageShell from './OwnerPageShell'
import { getOwnerMenuItems } from './ownerSidebarConfig'
import { authFetch } from '../../utils/session'
import './OwnerAppointmentsPage.css'
import { PaymentQueuePanel, VerifyPaymentModal } from './PaymentCheck'
import OwnerSessionCalendar from './calendar/OwnerSessionCalendar'
import { flowApi } from '../../utils/bookingFlowApi'
import { STAGE_LABELS } from '../../../api/_lib/bookingFlowRules'

const STATUSES = ['Confirmed', 'Pending', 'Reschedule Requested', 'Completed', 'Cancelled', 'No Show']
const PAGE_SIZE = 7
const WAITING = 'Waiting for therapist' // set by its stat card; it has no tab of its own
const TO_VERIFY = 'Payments to verify' // opened from the dashboard with ?filter=payments
// The pill shows where the booking is in the approval flow (always as text, never colour alone).
const STAGE_PILL = { awaiting_payment_check: 'oa-pill-orange', payment_rejected: 'oa-pill-orange', awaiting_therapist: 'oa-pill-yellow', confirmed: 'oa-pill-green', completed: 'oa-pill-blue', declined: 'oa-pill-gray', cancelled: 'oa-pill-gray', no_show: 'oa-pill-orange', reschedule_requested: 'oa-pill-orange' }
const stageLabel = (a) => STAGE_LABELS[a.stage] || a.status
const stagePill = (a) => STAGE_PILL[a.stage] || STATUS_PILL[a.status] || 'oa-pill-gray'

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }) : '—')
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

function Avatar({ appt, className }) {
  const [broken, setBroken] = useState(false)
  if (appt.avatar && !broken) return <img src={appt.avatar} alt={appt.patient} className={className} onError={() => setBroken(true)} />
  return <span className={className} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#e8f5f0', color: '#2c4a3e', fontWeight: 800 }} role="img" aria-label={appt.patient}>{initials(appt.patient)}</span>
}

// ── Icons ──────────────────────────────────────────────
function CalendarIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  )
}
function CheckCircleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </svg>
  )
}
function ClockIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  )
}
function XCircleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5l5 5M14.5 9.5l-5 5" />
    </svg>
  )
}
function EyeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

const STATUS_PILL = {
  Confirmed: 'oa-pill-green',
  Pending: 'oa-pill-yellow',
  Completed: 'oa-pill-gray',
  Cancelled: 'oa-pill-gray',
  'No Show': 'oa-pill-orange',
}

/* ── Appointment details: one white card, three small sections, no tiles ── */
const dayLong = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }) : '')
const timeRange = (t) => String(t || '').replace(/\s*[-\u2013]\s*/, ' to ').replace(/(\d+:\d+) (AM|PM) to (\d+:\d+) \2/, '$1 to $3 $2')
const phone = (n) => { const d = String(n || '').replace(/\D/g, ''); return /^0\d{10}$/.test(d) ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : String(n || '').trim() }
const peso = (n) => (n == null || n === '' ? '' : '\u20B1' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const present = (v) => v != null && String(v).trim() !== '' && String(v).trim() !== '\u2014'

function ViewModal({ appt, onClose, onReview }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const sections = [
    ['Session', [['Date', dayLong(appt.date)], ['Time', timeRange(appt.time)], ['Therapist', appt.therapist], ['Branch', appt.branch], ['Mode', appt.mode]]],
    ['Patient', [['Condition', appt.condition], ['Guardian', appt.guardian], ['Contact', phone(appt.contact)]]],
    ['Payment', [['Amount', peso(appt.total), 'money'], ['Booked on', dayLong(appt.bookedOn)]]],
  ].map(([title, rows]) => [title, rows.filter(([, v]) => present(v))]).filter(([, rows]) => rows.length)
  const canReview = onReview && appt.stage === 'awaiting_payment_check'
  return (
    <div className="oad-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="oad-card" role="dialog" aria-modal="true" aria-labelledby="oad-name" tabIndex={-1}>
        <span className="oad-handle" aria-hidden="true" />
        <header className="oad-head">
          <Avatar appt={appt} className="oad-avatar" />
          <div className="oad-who">
            <h2 id="oad-name">{appt.patient}</h2>
            <p>{appt.service}</p>
          </div>
          <span className={`oa-pill ${stagePill(appt)} oad-status`}>{stageLabel(appt)}</span>
          <button type="button" className="oad-x" onClick={onClose} aria-label="Close">&#10005;</button>
        </header>
        <div className="oad-body">
          {sections.map(([title, rows]) => (
            <section key={title} aria-label={title}>
              <h3>{title}</h3>
              <dl>{rows.map(([k, v, kind]) => <div key={k}><dt>{k}</dt><dd className={kind === 'money' ? 'money' : undefined}>{v}</dd></div>)}</dl>
            </section>
          ))}
          {appt.cancelledReason && <p className="oad-note">Cancelled: {appt.cancelledReason}</p>}
        </div>
        <footer className="oad-foot">
          <button type="button" className="oad-btn" onClick={onClose} data-autofocus>Close</button>
          {canReview && <button type="button" className="oad-btn primary" onClick={onReview}>Review payment &rsaquo;</button>}
        </footer>
      </div>
    </div>
  )
}

// 1 2 3 4 … 14: the first page, the last page and up to two pages either side of the current one.
function pageList(page, pages) {
  const set = new Set([1, pages])
  for (let i = page - 2; i <= page + 2; i += 1) if (i >= 1 && i <= pages) set.add(i)
  const sorted = [...set].sort((a, b) => a - b)
  const out = []
  sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push(n - sorted[i - 1] === 2 ? sorted[i - 1] + 1 : 'gap' + n); out.push(n) })
  return out
}

function Pagination({ page, pages, total, size, onPage }) {
  const from = total ? (page - 1) * size + 1 : 0
  const to = Math.min(total, page * size)
  return (
    <div className="oa-pager">
      <p className="oa-pager-info"><span className="oa-long">Showing {from} to {to} of {total} appointments</span><span className="oa-short">{from} to {to} of {total}</span></p>
      <nav className="oa-pager-nav" aria-label="Appointments pages">
        <button type="button" className="oa-pg" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">&lsaquo;</button>
        <span className="oa-pg-mobile" aria-hidden="true">Page {page} of {pages} &middot; {total} total</span>
        {pageList(page, pages).map((n) => (typeof n === 'string'
          ? <span key={n} className="oa-pg-gap" aria-hidden="true">&hellip;</span>
          : <button key={n} type="button" className={`oa-pg num${n === page ? ' on' : ''}`} aria-current={n === page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</button>))}
        <button type="button" className="oa-pg" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">&rsaquo;</button>
      </nav>
    </div>
  )
}

export default function OwnerAppointmentsPage({ user, onLogout, betaTier }) {
  const [appointments, setAppointments] = useState([])
  const [branchNames, setBranchNames] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [branchFilter, setBranchFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState(() => (new URLSearchParams(window.location.search).get('filter') === 'payments' ? TO_VERIFY : 'All'))
  const [datePreset, setDatePreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [viewing, setViewing] = useState(null)
  const [queue, setQueue] = useState([])
  const [reviewedList, setReviewedList] = useState([])
  const [filterSheet, setFilterSheet] = useState(false) // phones: branch and date live in a bottom sheet
  const [modal, setModal] = useState(null) // null | { id } : id = the payment to open (null = the list)
  const [notice, setNotice] = useState(null) // the green banner after the calendar changed a day
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1)
  const setPage = (n) => setParams((old) => { const next = new URLSearchParams(old); if (n <= 1) next.delete('page'); else next.set('page', String(n)); return next }, { replace: false })
  const loadQueue = () => flowApi.ownerQueue().then((d) => { setQueue(d.items); setReviewedList(d.reviewed || []) }).catch((e) => console.error('payment queue:', e.message))
  useEffect(() => {
    loadQueue()
    const id = setInterval(loadQueue, 60000)
    window.addEventListener('focus', loadQueue)
    return () => { clearInterval(id); window.removeEventListener('focus', loadQueue) }
  }, [])
  const reviewed = async (id) => { // take it off the list at once, then read the real state again
    if (id) setQueue((q) => q.filter((r) => r.id !== id))
    await Promise.all([loadQueue(), load(true)])
  }

  // The Session calendar changed a day: show the banner and read the table again (new Reschedule Requested statuses).
  const calendarChanged = (n) => { setNotice(n); load(true); window.scrollTo?.({ top: 0, behavior: 'smooth' }) }
  const viewRequests = (date) => { setStatusFilter('Reschedule Requested'); setDatePreset('custom'); setDateFrom(date); setDateTo(date); setNotice(null); setTimeout(() => document.querySelector('.oa-tabs-row')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 50) }
  const openFromCalendar = (id) => { const found = appointments.find((a) => a.id === id); if (found) setViewing(found) }

  const applyPreset = (p) => {
    setDatePreset(p)
    if (p === 'all' || p === 'custom') {
      if (p === 'all') { setDateFrom(''); setDateTo('') }
      return
    }
    const today = new Date()
    const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
    const shift = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return d }
    if (p === 'today') { setDateFrom(ymd(today)); setDateTo(ymd(today)) }
    else if (p === 'next7') { setDateFrom(ymd(today)); setDateTo(ymd(shift(7))) }
    else if (p === 'last7') { setDateFrom(ymd(shift(-7))); setDateTo(ymd(today)) }
    else if (p === 'last30') { setDateFrom(ymd(shift(-30))); setDateTo(ymd(today)) }
    else if (p === 'month') {
      const [y, m] = ymd(today).split('-').map(Number)
      setDateFrom(`${y}-${String(m).padStart(2, '0')}-01`)
      setDateTo(`${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`)
    }
  }

  const load = (quiet) => {
    if (quiet !== true) setLoading(true)
    setError('')
    authFetch('/api/owner/appointments')
      .then((d) => { setAppointments(d.appointments); setBranchNames(d.branches) })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  const BRANCHES = useMemo(() => branchNames, [branchNames])

  const filtered = appointments.filter((a) => {
    const q = search.toLowerCase()
    const matchSearch = a.patient.toLowerCase().includes(q) || a.therapist.toLowerCase().includes(q) || a.service.toLowerCase().includes(q) || a.guardian.toLowerCase().includes(q)
    const matchBranch = branchFilter === 'All' || a.branch === branchFilter
    const matchStatus = statusFilter === 'All' || (statusFilter === TO_VERIFY ? a.stage === 'awaiting_payment_check' : statusFilter === WAITING ? a.stage === 'awaiting_therapist' : a.status === statusFilter)
    const apptDay = a.date ? new Date(a.date).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : ''
    const matchDate = (!dateFrom || (apptDay && apptDay >= dateFrom)) && (!dateTo || (apptDay && apptDay <= dateTo))
    return matchSearch && matchBranch && matchStatus && matchDate
  })

  // Back to page 1 whenever the filters change (but not on the first render, so a refresh on ?page=2 stays on page 2).
  const firstRun = useRef(true)
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return }
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, branchFilter, statusFilter, dateFrom, dateTo])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages)
  useEffect(() => { if (!loading && page > pages) setPage(pages) }, [loading, page, pages]) // eslint-disable-line react-hooks/exhaustive-deps
  const pageRows = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)

  const counts = {
    total: appointments.length,
    confirmed: appointments.filter((a) => a.status === 'Confirmed').length,
    toVerify: queue.length,
    waiting: appointments.filter((a) => a.stage === 'awaiting_therapist').length,
    cancelled: appointments.filter((a) => a.status === 'Cancelled').length,
  }

  return (
    <OwnerPageShell
      user={user}
      onLogout={onLogout}
      title="Appointments"
      subtitle="Monitor bookings and verify payments across all branches"
      className="oa-shell"
      icon={<CalendarIcon />}
      menuItems={getOwnerMenuItems(betaTier)}
    >
      {notice && (
        <div className="oc-banner" role="status">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <span>{notice.message}</span>
          {notice.requests && <button type="button" onClick={() => viewRequests(notice.date)}>View requests</button>}
          <button type="button" className="oc-bx" onClick={() => setNotice(null)} aria-label="Dismiss">&#10005;</button>
        </div>
      )}

      {/* KPI Cards: each one applies its filter */}
      <div className="oa-kpi-grid">
        {[
          ['teal', counts.total, 'Total appointments', 'All', <CalendarIcon />],
          [`orange${counts.toVerify > 0 ? ' hot' : ''}`, counts.toVerify, 'Payments to verify', TO_VERIFY, <ClockIcon />],
          ['green', counts.confirmed, 'Confirmed', 'Confirmed', <CheckCircleIcon />],
          ['amber', counts.waiting, 'Waiting for therapist', WAITING, <ClockIcon />],
          ['grey', counts.cancelled, 'Cancelled', 'Cancelled', <XCircleIcon />],
        ].map(([tone, value, label, filter, icon]) => (
          <button key={label} type="button" className={`oa-kpi-card ${tone}${statusFilter === filter ? ' sel' : ''}`} onClick={() => setStatusFilter(filter)} aria-pressed={statusFilter === filter}>
            <div className="oa-kpi-icon">{icon}</div>
            <div className="oa-kpi-value">{value}</div>
            <div className="oa-kpi-label">{label}</div>
          </button>
        ))}
      </div>

      <OwnerSessionCalendar onChanged={calendarChanged} onOpenAppointment={openFromCalendar} />

      <PaymentQueuePanel items={queue} reviewed={reviewedList} onReview={(id) => setModal({ id })} onSeeAll={(id) => setModal({ id: id || null })} />

      {/* Toolbar */}
      <div className="oa-toolbar">
        <div className="oa-search-wrap">
          <svg className="oa-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
          </svg>
          <input
            className="oa-search"
            placeholder="Search by patient, therapist, service or guardian…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button type="button" className="oa-filter-btn" onClick={() => setFilterSheet(true)} aria-label="Filters: branch and date" aria-haspopup="dialog">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5z" /></svg>
        </button>
        <div className={`oa-selects${filterSheet ? ' open' : ''}`} role={filterSheet ? 'dialog' : undefined} aria-label="Filters">
        <div className="oa-sheet-head"><strong>Filters</strong><button type="button" className="oa-sheet-x" onClick={() => setFilterSheet(false)} aria-label="Close filters">&#10005;</button></div>
        <select className="oa-branch-select" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
          <option value="All">All Branches</option>
          {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select className="oa-branch-select" value={datePreset} onChange={(e) => applyPreset(e.target.value)} aria-label="Date range">
          <option value="all">All Dates</option>
          <option value="today">Today</option>
          <option value="next7">Next 7 Days</option>
          <option value="last7">Last 7 Days</option>
          <option value="last30">Last 30 Days</option>
          <option value="month">This Month</option>
          <option value="custom">Custom Range</option>
        </select>
        {datePreset === 'custom' && (
          <div className="oa-date-range">
            <input type="date" className="oa-branch-select" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
            <span>to</span>
            <input type="date" className="oa-branch-select" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
          </div>
        )}
        <button type="button" className="oa-sheet-done" onClick={() => setFilterSheet(false)}>Show results</button>
        </div>
        {filterSheet && <div className="oa-sheet-backdrop" onClick={() => setFilterSheet(false)} aria-hidden="true" />}
      </div>
      <div className="oa-tabs-row">
        <div className="oa-filter-tabs">
          {['All', TO_VERIFY, ...STATUSES].map((s) => (
            <button key={s} className={`oa-filter-tab ${statusFilter === s ? 'active' : ''}`} onClick={() => setStatusFilter(s)}>
              {s}{s === TO_VERIFY && counts.toVerify > 0 && <span className="oa-tab-count">{counts.toVerify}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Appointments Table */}
      <section className="admin-table-card oa-table-card">
        <div className="admin-table-scroll">
          <table className="admin-table oa-appts-table">
            <colgroup><col /><col style={{ width: 120 }} /><col style={{ width: 160 }} /><col style={{ width: 112 }} /><col style={{ width: 118 }} /><col style={{ width: 160 }} /><col style={{ width: 64 }} /></colgroup>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Therapist</th>
                <th>Service</th>
                <th>Branch</th>
                <th>Date &amp; Time</th>
                <th>Status</th>
                <th className="oa-th-action">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7}><p className="oa-empty">Loading appointments…</p></td></tr>
              ) : error ? (
                <tr><td colSpan={7}><p className="oa-empty">{error} <button type="button" className="oa-btn-cancel" onClick={load}>Try again</button></p></td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7}><p className="oa-empty">{appointments.length ? 'No appointments match your search.' : 'No appointments have been recorded yet.'}</p></td></tr>
              ) : pageRows.map((a) => (
                <tr key={a.id}>
                  <td className="oa-cell-patient" data-label="Patient">
                    <div className="oa-table-person">
                      <Avatar appt={a} className="oa-avatar" />
                      <div className="oa-person-text">
                        <div className="oa-table-name">{a.patient}</div>
                        <div className="oa-table-sub oa-sub-booked">Booked {fmtDate(a.bookedOn)}</div>
                        <div className="oa-table-sub oa-sub-when">{fmtDate(a.date)}{a.time ? `, ${a.time}` : ''}</div>
                        <div className="oa-table-sub oa-sub-people">{[a.therapist, a.branch].filter(Boolean).join(' \u00B7 ')}</div>
                      </div>
                    </div>
                  </td>
                  <td data-label="Therapist">{a.therapist || '—'}</td>
                  <td data-label="Service"><span className="oa-service-badge">{a.service}</span></td>
                  <td data-label="Branch"><span className="oa-branch-badge">{a.branch || '—'}</span></td>
                  <td data-label="Date & Time">
                    <div className="oa-datetime">
                      <span className="oa-date">{fmtDate(a.date)}</span>
                      <span className="oa-time">{a.time}</span>
                    </div>
                  </td>
                  <td data-label="Status"><span className={`oa-pill ${stagePill(a)}`}>{stageLabel(a)}</span></td>
                  <td className="oa-cell-actions" data-label="Action">
                    <div className="oa-table-actions">
                      <button type="button" className="oa-icon-btn oa-icon-view" onClick={() => setViewing(a)} title="View" aria-label="View appointment">
                        <EyeIcon />
                      </button>
                    </div>
                  </td>
                  <td className="oa-m-sub">{[a.therapist, a.branch].filter(Boolean).join(' \u00B7 ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && !error && filtered.length > 0 && <Pagination page={current} pages={pages} total={filtered.length} size={PAGE_SIZE} onPage={setPage} />}
      </section>

      {viewing && <ViewModal appt={viewing} onClose={() => setViewing(null)} onReview={queue.some((q) => q.id === viewing.id) ? () => { setViewing(null); setModal({ id: viewing.id }) } : null} />}
      {modal && <VerifyPaymentModal items={queue} reviewed={reviewedList} initialId={modal.id} onClose={() => setModal(null)} onDone={reviewed} />}
    </OwnerPageShell>
  )
}
