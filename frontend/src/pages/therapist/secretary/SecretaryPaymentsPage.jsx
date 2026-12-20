import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, CircleDollarSign, Search, ShieldCheck } from 'lucide-react'
import { Navigate } from 'react-router-dom'
import TherapistPageShell from '../TherapistPageShell'
import { getTherapistMenuItems } from '../therapistSidebarConfig'
import useSecretary from '../../../hooks/useSecretary'
import { flowApi } from '../../../utils/bookingFlowApi'
import { pesoFromCentavos } from '../../../../api/_lib/bookingFlowRules'
import ReviewPaymentModal, { PaymentConfirmedPopup } from './ReviewPaymentModal'
import './secretary.css'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
const clock = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '')
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

function Row({ r, kind, onReview }) {
  const money = kind === 'needs' ? r.proof.amountCentavos : r.amountCentavos
  const method = kind === 'needs' ? r.proof.methodLabel : r.methodLabel
  const time = kind === 'needs' ? clock(r.proof.paidAt) : r.decidedAt ? clock(r.decidedAt) : ''
  return (
    <li className="sp-row">
      <span className="sp-face" aria-hidden="true">{initials(r.patientName)}</span>
      <div className="sp-who"><strong>{r.patientName}</strong><em>{day(r.date)} · {fmt12(r.start)}</em>
        <span className="sp-line2"><span className="sp-svc">{r.service}</span><span className="sp-meta">{method}{time ? ` · ${time}` : ''}</span></span>
      </div>
      <div className="sp-right">
        <b className="sp-money">{money != null ? pesoFromCentavos(money) : ''}</b>
        {kind === 'needs' ? <span className="sp-chip warn">Needs check</span> : <span className={`sp-chip ${kind === 'rejected' ? 'warn' : 'ok'}`}>{kind === 'rejected' ? 'Rejected' : 'Confirmed'}</span>}
      </div>
      {kind === 'needs' && <button type="button" className="sp-btn primary sm" onClick={() => onReview(r.id)}>Review <ChevronRight size={16} aria-hidden="true" /></button>}
    </li>
  )
}

// "Payments to verify" for a branch secretary (mockup 528). Only this branch's payments ever reach this page: the server limits the
// list to the secretary's branch, and checks it again on every confirm or reject.
export default function SecretaryPaymentsPage({ user, onLogout, betaTier }) {
  const secretary = useSecretary(user?.role)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('needs')
  const [q, setQ] = useState('')
  const [reviewId, setReviewId] = useState(null)
  const [done, setDone] = useState(null)

  const load = useCallback(() => flowApi.ownerQueue().then(setData).catch((e) => setError(e.message || 'Could not load payments.')), [])
  useEffect(() => { load() }, [load])

  const lists = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hit = (r, ref) => !needle || `${r.patientName} ${r.guardianName || ''} ${ref || ''}`.toLowerCase().includes(needle)
    const needs = (data?.items || []).filter((r) => hit(r, r.proof.referenceNo))
    const reviewed = data?.reviewed || []
    return { needs, confirmed: reviewed.filter((r) => r.outcome !== 'sent_back' && hit(r, r.referenceNo)), rejected: reviewed.filter((r) => r.outcome === 'sent_back' && hit(r, r.referenceNo)) }
  }, [data, q])

  if (secretary && !secretary.isSecretary) return <Navigate to="/therapist/dashboard" replace />
  const stats = data?.stats || { waiting: 0, amountCentavos: 0, confirmedToday: 0 }
  const review = data?.items.find((i) => i.id === reviewId) || null
  const shown = lists[tab]
  const afterDecision = async () => { setReviewId(null); await load() }

  return (
    <TherapistPageShell user={user} onLogout={onLogout} title="Payments to verify" subtitle={`${secretary?.branchName || 'Your branch'} · confirm that the amount paid is correct`} menuItems={getTherapistMenuItems(betaTier)}>
      <div className="sp-page">
        <div className="sp-stats">
          <div className="sp-stat amber"><span className="sp-stat-ico"><ShieldCheck size={20} aria-hidden="true" /></span><b>{stats.waiting}</b><small>Waiting for you</small></div>
          <div className="sp-stat green"><span className="sp-stat-ico"><CircleDollarSign size={20} aria-hidden="true" /></span><b>{pesoFromCentavos(stats.amountCentavos).replace('.00', '')}</b><small>Amount waiting</small></div>
          <div className="sp-stat blue"><span className="sp-stat-ico"><ShieldCheck size={20} aria-hidden="true" /></span><b>{stats.confirmedToday}</b><small>Confirmed today</small></div>
        </div>

        <div className="sp-toolbar">
          <div className="sp-tabs" role="tablist">
            {[['needs', 'To verify', lists.needs.length], ['confirmed', 'Confirmed', lists.confirmed.length], ['rejected', 'Rejected', lists.rejected.length]].map(([id, label, n]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label} <span>{n}</span></button>
            ))}
          </div>
          <label className="sp-search"><Search size={17} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient, guardian or reference number…" aria-label="Search payments" /></label>
        </div>

        {error && <p className="sp-msg bad" role="alert">{error}</p>}
        {!data && !error && <p className="sp-empty">Loading payments…</p>}
        {data && !shown.length && <p className="sp-empty">{tab === 'needs' ? 'Nothing is waiting for your check. New payments will show up here.' : q ? 'No payments match your search.' : 'Nothing here yet.'}</p>}
        {data && shown.length > 0 && <ul className="sp-list">{shown.map((r) => <Row key={r.id} r={r} kind={tab} onReview={setReviewId} />)}</ul>}
      </div>

      {review && <ReviewPaymentModal item={review} onClose={() => setReviewId(null)} onConfirmed={async (it) => { setReviewId(null); setDone(it); await load() }} onRejected={afterDecision} />}
      {done && <PaymentConfirmedPopup item={done} hasNext={(data?.items || []).some((i) => i.id !== done.id)} onBack={() => setDone(null)} onNext={() => { const n = (data?.items || []).find((i) => i.id !== done.id); setDone(null); if (n) setReviewId(n.id) }} />}
    </TherapistPageShell>
  )
}
