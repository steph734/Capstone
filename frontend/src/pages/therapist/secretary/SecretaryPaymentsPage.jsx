import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, CircleDollarSign, Info, Search, ShieldCheck, X, Check } from 'lucide-react'
import TherapistPageShell from '../TherapistPageShell'
import { getTherapistMenuItems } from '../therapistSidebarConfig'
import ReceiptThumb from '../../../components/requests/ReceiptThumb'
import ReceiptLightbox from '../../../components/payments/ReceiptLightbox'
import { getReceiptBlob } from '../../../utils/bookingPayments'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import useSecretary from '../../../hooks/useSecretary'
import { flowApi } from '../../../utils/bookingFlowApi'
import { pesoFromCentavos } from '../../../../api/_lib/bookingFlowRules'
import ReviewPaymentModal, { PaymentConfirmedPopup, PaymentRejectedPopup } from './ReviewPaymentModal'
import './secretary.css'
import PaoPanda from '../../../components/PaoPanda'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
const clock = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '')
const stamp = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const manilaKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(d))

const METHODS = [['all', 'All'], ['gcash', 'GCash'], ['paymaya', 'Maya'], ['gotyme', 'GoTyme']]
const DATES = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']]
const THERAPIST = { sent: ['Waiting for therapist', 'amber'], confirmed: ['Therapist accepted', 'green'], declined: ['Therapist declined', 'red'] }

// Today / this week (Monday to Sunday) / this month, as Manila calendar days. Custom uses the two dates typed.
function inRange(date, preset, from, to, now = new Date()) {
  if (!date) return true
  const k = manilaKey(date)
  const today = manilaKey(now)
  if (preset === 'today') return k === today
  if (preset === 'month') return k.slice(0, 7) === today.slice(0, 7)
  if (preset === 'week') {
    const t = new Date(`${today}T00:00:00Z`); const dow = (t.getUTCDay() + 6) % 7
    const start = new Date(t.getTime() - dow * 86400000).toISOString().slice(0, 10)
    const end = new Date(t.getTime() + (6 - dow) * 86400000).toISOString().slice(0, 10)
    return k >= start && k <= end
  }
  return (!from || k >= from) && (!to || k <= to)
}

function Select({ label, value, options, onChange }) {
  return (
    <label className="spy-filter"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
  )
}

function Stat({ tone, icon: Icon, value, label, sub }) {
  return (
    <div className={`spy-stat ${tone}`}>
      <span className="spy-stat-ico"><Icon size={26} aria-hidden="true" /></span>
      <div><b>{value}</b><strong>{label}</strong><small>{sub}</small></div>
    </div>
  )
}

// Needs-check rows, the same look as the Owner's list.
// Small receipt picture: fetched with the signed-in session (never a public link); click opens it full size.
function MiniReceipt({ url, title }) {
  const [src, setSrc] = useState('')
  const [zoom, setZoom] = useState(false)
  useEffect(() => {
    if (!url) return undefined
    let live = true; let made = ''
    getReceiptBlob(url).then((b) => { if (live) { made = URL.createObjectURL(b); setSrc(made) } }).catch(() => {})
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [url])
  if (!url) return null
  return (
    <>
      <button type="button" className="spy-thumb" disabled={!src} onClick={() => setZoom(true)} aria-label="View receipt full size">
        {src ? <img src={src} alt="Receipt thumbnail" /> : <span className="spy-thumb-ph" />}
      </button>
      {zoom && <ReceiptLightbox src={src} title={title} onClose={() => setZoom(false)} />}
    </>
  )
}

// "Waiting 15 min" / "Waiting 3 hr"; orange after 12 hours, red after 22 (the therapist's 24-hour clock starts once it is confirmed).
function waiting(paidAt, now) {
  if (!paidAt) return null
  const mins = Math.max(0, Math.floor((now - new Date(paidAt).getTime()) / 60000))
  const label = mins < 60 ? `Waiting ${mins} min` : mins < 1440 ? `Waiting ${Math.floor(mins / 60)} hr` : `Waiting ${Math.floor(mins / 1440)} d`
  return { label, tone: mins >= 22 * 60 ? 'red' : mins >= 12 * 60 ? 'amber' : '' }
}

// Needs-check rows: one full-width flex row; the text block takes the free space.
function NeedsRow({ r, onReview, now }) {
  const w = waiting(r.proof.paidAt, now)
  return (
    <li className="spy-row">
      {r.avatar ? <img className="spy-face" src={r.avatar} alt="" /> : <span className="spy-face" aria-hidden="true">{initials(r.patientName)}</span>}
      <div className="spy-who">
        <span className="spy-name"><strong>{r.patientName}</strong>{r.guardianName && <span className="spy-guardian">Guardian: {r.guardianName}</span>}</span>
        <em>{day(r.date)} · {fmt12(r.start)} session</em>
        <span className="spy-line2"><span className="spy-svc">{r.service}</span><span className="spy-meta"><b>{r.proof.methodLabel}</b> · submitted {clock(r.proof.paidAt)}</span></span>
      </div>
      <MiniReceipt url={r.proof.receiptUrl} title={`${r.patientName} receipt`} />
      <div className="spy-right"><b className="spy-money">{pesoFromCentavos(r.proof.amountCentavos)}</b>
        <span className="spy-chips"><span className="spy-chip warn">Needs check</span>{w && <span className={`spy-chip wait ${w.tone}`}>{w.label}</span>}</span>
      </div>
      <button type="button" className="spy-btn primary sm spy-review" onClick={() => onReview(r.id)}>Review <ChevronRight size={16} aria-hidden="true" /></button>
    </li>
  )
}

// Confirmed and Rejected tables. Under 700px every row becomes a card (see secretary.css).
function PaymentsTable({ rows, rejected, onOpen }) {
  return (
    <div className="spy-table-card">
      <table className="spy-table">
        <thead><tr><th>Patient</th><th>Session</th><th>Method</th><th>{rejected ? 'Rejected' : 'Confirmed'}</th><th className="r">Amount</th><th>{rejected ? 'Reason' : 'Therapist'}</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const [label, tone] = THERAPIST[r.outcome] || THERAPIST.sent
            return (
              <tr key={r.id} tabIndex={0} onClick={() => onOpen(r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r) } }}>
                <td data-label="Patient"><span className="spy-pt"><span className="spy-face sm" aria-hidden="true">{initials(r.patientName)}</span><strong>{r.patientName}</strong></span></td>
                <td data-label="Session"><span className="spy-svc">{r.service}</span></td>
                <td data-label="Method">{r.methodLabel}</td>
                <td data-label={rejected ? 'Rejected' : 'Confirmed'}>{stamp(r.decidedAt)}</td>
                <td data-label="Amount" className="r"><b>{r.amountCentavos != null ? pesoFromCentavos(r.amountCentavos) : '—'}</b></td>
                <td data-label={rejected ? 'Reason' : 'Therapist'}>{rejected ? <span className="spy-reason">{r.rejectedReason || '—'}</span> : <span className={`spy-tchip ${tone}`}>{label}</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// Read-only detail of a payment that was already decided: receipt, amounts, who and when.
function DetailDrawer({ r, onClose }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const rejected = r.outcome === 'sent_back'
  const [label, tone] = THERAPIST[r.outcome] || THERAPIST.sent
  return (
    <div className="spy-backdrop drawer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside ref={ref} className="spy-drawer" role="dialog" aria-modal="true" aria-labelledby="spy-drawer-title" tabIndex={-1}>
        <header className="spy-modal-head">
          <span className="spy-tile">{rejected ? <X size={20} aria-hidden="true" /> : <Check size={20} aria-hidden="true" />}</span>
          <div><h2 id="spy-drawer-title">{r.patientName}</h2><p>{r.service} · {day(r.date)} · {fmt12(r.start)}</p></div>
          <button type="button" className="spy-x" onClick={onClose} aria-label="Close" data-autofocus><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="spy-drawer-body">
          {r.receiptUrl && <div className="spy-receipt-card"><ReceiptThumb key={r.attemptId} url={r.receiptUrl} title={`${r.patientName} receipt`} /></div>}
          <dl className="spy-facts">
            {[['Method', r.methodLabel], ['Amount', r.amountCentavos != null ? pesoFromCentavos(r.amountCentavos) : '—'], ['Reference no.', r.referenceNo || 'Not given'], ['Paid', stamp(r.paidAt)], [rejected ? 'Rejected by' : 'Confirmed by', r.reviewedBy || '—'], [rejected ? 'Rejected' : 'Confirmed', stamp(r.decidedAt)], ['Therapist', r.therapistName || '—']].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {rejected ? <p className="spy-msg bad"><Info size={16} aria-hidden="true" /> {r.rejectedReason || 'Sent back to the parent.'}</p> : <p className="spy-msg soft"><span className={`spy-tchip ${tone}`}>{label}</span></p>}
        </div>
      </aside>
    </div>
  )
}

function Skeleton() {
  return <div className="spy-skel" aria-busy="true" aria-label="Loading payments">{[0, 1, 2].map((i) => <span key={i} />)}</div>
}

// "Payments to verify" for a branch secretary. Only this branch's payments ever reach this page: the server limits the list to
// the secretary's branch and checks it again on every confirm or reject.
export default function SecretaryPaymentsPage({ user, onLogout, betaTier }) {
  const secretary = useSecretary(user?.role)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('needs')
  const [q, setQ] = useState('')
  const [method, setMethod] = useState('all')
  const [date, setDate] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reviewId, setReviewId] = useState(null)
  const [done, setDone] = useState(null)
  const [rejectedDone, setRejectedDone] = useState(null)
  const [detail, setDetail] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id) }, [])

  const load = useCallback(() => { setError(''); return flowApi.ownerQueue().then(setData).catch((e) => setError(e.message || 'Could not load payments.')) }, [])
  useEffect(() => { load() }, [load])

  const branch = secretary?.branchName || 'your branch'
  const lists = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const pass = (r, ref, m, when) => (!needle || `${r.patientName} ${r.guardianName || ''} ${ref || ''}`.toLowerCase().includes(needle)) && (method === 'all' || m === method) && inRange(when, date, from, to)
    const reviewed = data?.reviewed || []
    return {
      needs: (data?.items || []).filter((r) => pass(r, r.proof.referenceNo, r.proof.method, r.proof.paidAt)).sort((x, y) => new Date(x.proof.paidAt || 0) - new Date(y.proof.paidAt || 0)),
      confirmed: reviewed.filter((r) => r.outcome !== 'sent_back' && pass(r, r.referenceNo, r.method, r.decidedAt)),
      rejected: reviewed.filter((r) => r.outcome === 'sent_back' && pass(r, r.referenceNo, r.method, r.decidedAt)),
    }
  }, [data, q, method, date, from, to])

  if (secretary && !secretary.isSecretary) return <Navigate to="/therapist/dashboard" replace />
  const stats = data?.stats || { waiting: 0, amountCentavos: 0, confirmedToday: 0 }
  const allReviewed = data?.reviewed || []
  const confirmedWeek = allReviewed.filter((r) => r.outcome !== 'sent_back' && inRange(r.decidedAt, 'week')).length
  const review = data?.items.find((i) => i.id === reviewId) || null
  const loading = !data && !error
  const shown = lists[tab]
  const recent = allReviewed.filter((r) => r.outcome !== 'sent_back').slice(0, 3)
  const afterDecision = async (it) => { setReviewId(null); if (it) setRejectedDone(it); await load() }

  return (
    <TherapistPageShell user={user} onLogout={onLogout} title="Payments to verify" subtitle={`${branch} · confirm that the amount paid is correct`} menuItems={getTherapistMenuItems(betaTier)}>
      <div className="spy-page">
        <div className="spy-stats">
          <Stat tone="amber" icon={ShieldCheck} value={stats.waiting} label="Waiting for you" sub={stats.waiting ? 'Needs your check' : 'Nothing to check'} />
          <Stat tone="green" icon={CircleDollarSign} value={pesoFromCentavos(stats.amountCentavos).replace('.00', '')} label="Amount waiting" sub={`Across ${stats.waiting} ${stats.waiting === 1 ? 'payment' : 'payments'}`} />
          <Stat tone="blue" icon={Check} value={stats.confirmedToday} label="Confirmed today" sub={`${confirmedWeek} this week`} />
        </div>

        <div className="spy-toolbar">
          <div className="spy-tabs" role="tablist">
            {[['needs', 'To verify', lists.needs.length], ['confirmed', 'Confirmed', lists.confirmed.length], ['rejected', 'Rejected', lists.rejected.length]].map(([id, label, n]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label} <span>{n}</span></button>
            ))}
          </div>
          <label className="spy-search"><Search size={17} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient or reference no..." aria-label="Search payments" /></label>
          <Select label="Method" value={method} options={METHODS} onChange={setMethod} />
          <Select label="Date" value={date} options={DATES} onChange={setDate} />
          {date === 'custom' && (
            <span className="spy-range"><input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /><span>to</span><input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></span>
          )}
        </div>

        {error && <p className="spy-msg bad" role="alert">{error} <button type="button" className="spy-link" onClick={load}>Retry</button></p>}
        {loading && <Skeleton />}

        {data && tab === 'needs' && (shown.length > 0 ? (
          <>
            <ul className="spy-list">{shown.map((r) => <NeedsRow key={r.id} r={r} onReview={setReviewId} now={now} />)}</ul>
            <p className="spy-hint"><Info size={15} aria-hidden="true" /> Compare the receipt with the session price before you confirm. The therapist is notified once you confirm.</p>
          </>
        ) : (
          <>
            <section className="spy-empty-card">
              <PaoPanda name="thumbsup" height={120} />
              <h2>{(data.items || []).length ? 'No payments match' : 'You are all caught up'}</h2>
              <p>{(data.items || []).length ? 'Try a different search or filter.' : `Nothing is waiting for your check. New payments from ${branch} will show up here and you will get a notification.`}</p>
              <button type="button" className="spy-btn" onClick={() => setTab('confirmed')}>View confirmed payments</button>
            </section>
            {recent.length > 0 && (
              <section className="spy-recent">
                <div className="spy-recent-head"><h2>Recently confirmed</h2><button type="button" className="spy-link" onClick={() => setTab('confirmed')}>See all</button></div>
                <PaymentsTable rows={recent} onOpen={setDetail} />
              </section>
            )}
          </>
        ))}

        {data && tab !== 'needs' && (shown.length > 0 ? (
          <>
            <PaymentsTable rows={shown} rejected={tab === 'rejected'} onOpen={setDetail} />
            {tab === 'confirmed' && <p className="spy-hint"><Info size={15} aria-hidden="true" /> After you confirm a payment, the therapist has 24 hours to accept or decline the booking.</p>}
          </>
        ) : <p className="spy-empty">{q || method !== 'all' ? 'No payments match your search.' : tab === 'rejected' ? 'No rejected payments.' : 'Nothing confirmed yet in this period.'}</p>)}
      </div>

      {review && <ReviewPaymentModal item={review} onClose={() => setReviewId(null)} onConfirmed={async (it) => { setReviewId(null); setDone(it); await load() }} onRejected={afterDecision} />}
      {done && <PaymentConfirmedPopup item={done} hasNext={(data?.items || []).some((i) => i.id !== done.id)} onBack={() => setDone(null)} onNext={() => { const n = (data?.items || []).find((i) => i.id !== done.id); setDone(null); if (n) setReviewId(n.id) }} />}
      {rejectedDone && <PaymentRejectedPopup item={rejectedDone} hasNext={(data?.items || []).some((i) => i.id !== rejectedDone.id)} onBack={() => setRejectedDone(null)} onNext={() => { const n = (data?.items || []).find((i) => i.id !== rejectedDone.id); setRejectedDone(null); if (n) setReviewId(n.id) }} />}
      {detail && <DetailDrawer r={detail} onClose={() => setDetail(null)} />}
    </TherapistPageShell>
  )
}
