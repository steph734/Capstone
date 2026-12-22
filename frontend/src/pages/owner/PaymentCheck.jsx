import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, ChevronRight, Eye, Info, RefreshCw, ShieldCheck, X } from 'lucide-react'
import ReceiptThumb from '../../components/requests/ReceiptThumb'
import useDialogA11y from '../../components/payments/useDialogA11y'
import { flowApi } from '../../utils/bookingFlowApi'
import { OWNER_REJECT_REASONS, REJECT_HOLD_HOURS, REJECT_MESSAGE_MAX, pesoFromCentavos, validateOwnerReject } from '../../../api/_lib/bookingFlowRules'
import './PaymentCheck.css'
import PaoPanda from '../../components/PaoPanda'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
const stamp = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not given')
const clock = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '')
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const Face = ({ name }) => <span className="pcq-face" aria-hidden="true">{initials(name)}</span>

const OUTCOME = {
  sent: ['Sent to therapist', 'blue'],
  confirmed: ['Confirmed', 'ok'],
  declined: ['Therapist declined', 'warn'],
  sent_back: ['Sent back to guardian', 'warn'],
  needs: ['Needs check', 'warn'],
}
const Chip = ({ kind, who }) => {
  if (kind === 'needs' && who) return <span className="pcq-chip blue">Waiting for {who}</span>
  const [label, tone] = OUTCOME[kind] || OUTCOME.sent; return <span className={`pcq-chip ${tone}`}>{label}</span> }
const byPaid = (a, b) => new Date(a.proof.paidAt || 0) - new Date(b.proof.paidAt || 0)

// One row of the panel: a payment that needs a check (Review button) or one that was already reviewed (status chip).
// The pieces are grid areas, so the same markup is a row on wide screens and a small card on phones.
function PanelRow({ r, reviewed, onReview, onOpen }) {
  const proof = reviewed ? { methodLabel: r.methodLabel, paidAt: r.paidAt, amountCentavos: r.amountCentavos } : r.proof
  return (
    <li className={reviewed ? 'rev' : 'need'}>
      <span className="pcq-a-face"><Face name={r.patientName} /></span>
      <span className="pcq-who pcq-a-who"><strong>{r.patientName}</strong><em>{day(r.date)} &middot; {fmt12(r.start)}</em></span>
      <span className="pcq-line2">
        <span className="pcq-service pcq-a-svc">{r.service}</span>
        <span className="pcq-meta pcq-a-meta">{proof.methodLabel} &middot; {proof.paidAt ? clock(proof.paidAt) : 'reviewed'}{reviewed && r.reviewedBy ? ` · by ${r.reviewedBy}` : ''}</span>
      </span>
      <b className="pcq-money pcq-a-amt">{proof.amountCentavos != null ? pesoFromCentavos(proof.amountCentavos) : ''}</b>
      <span className="pcq-a-act">
        {reviewed
          ? <button type="button" className="pcq-chipbtn" onClick={() => onOpen(r.id)} aria-label={`View ${r.patientName}'s payment`}><Chip kind={r.outcome} /></button>
          : r.canReview === false
            ? <button type="button" className="pcq-btn" onClick={() => onReview(r.id)}><Eye size={16} aria-hidden="true" /> View</button>
            : <button type="button" className="pcq-btn primary" onClick={() => onReview(r.id)}><span>Review</span><span className="pcq-btn-long"> payment</span> <ChevronRight size={16} aria-hidden="true" /></button>}
      </span>
    </li>
  )
}

// The "Payments to verify" panel above the appointments table: at most two rows (the oldest payment that needs a check, then
// the next most recent one). Everything else is behind "See all".
export function PaymentQueuePanel({ items, reviewed = [], onReview, onSeeAll }) {
  const total = items.length + reviewed.length
  if (!total) return null
  const handler = items.find((i) => i.handledBy)?.handledBy || reviewed.find((r) => r.verifiedByRole === 'secretary')?.reviewedBy || null
  const waitingForSecretary = items.filter((i) => i.canReview === false).length
  const needs = [...items].sort(byPaid)
  const rows = []
  if (needs[0]) rows.push({ r: needs[0], reviewed: false })
  const second = needs.length > 1 ? { r: needs[needs.length - 1], reviewed: false } : reviewed[0] ? { r: reviewed[0], reviewed: true } : null
  if (second) rows.push(second)
  else if (!needs[0] && reviewed[0]) rows.push({ r: reviewed[0], reviewed: true })
  if (!needs[0] && reviewed[1] && rows.length < 2) rows.push({ r: reviewed[1], reviewed: true })
  return (
    <section className="pcq-panel" aria-label="Payments to verify">
      <header>
        <span className="pcq-tile"><ShieldCheck size={20} aria-hidden="true" /></span>
        <h2>Payments to verify</h2>
        {items.length > 0 && <span className="pcq-count"><span className="pcq-long">{waitingForSecretary === items.length ? `${waitingForSecretary} waiting for the secretary` : `${items.length - waitingForSecretary} ${items.length - waitingForSecretary === 1 ? 'needs' : 'need'} your check`}</span><span className="pcq-short">{items.length} to check</span></span>}
        {handler && <span className="pcq-handler"><span className="pcq-face sm" aria-hidden="true">{initials(handler)}</span>Handled by {handler} &middot; Secretary</span>}
        <button type="button" className="pcq-seeall" onClick={() => onSeeAll(null)}>See all<span className="pcq-total"> ({total})</span> <ChevronRight size={16} aria-hidden="true" /></button>
      </header>
      <ul>
        {rows.map(({ r, reviewed: rev }) => <PanelRow key={r.id} r={r} reviewed={rev} onReview={onReview} onOpen={onSeeAll} />)}
      </ul>
      {handler && <p className="pcq-foot-note"><Info size={15} aria-hidden="true" /> Payments are confirmed by the branch secretary. You can change this under Branches &gt; Edit branch &gt; Secretary.</p>}
    </section>
  )
}

function Dialog({ labelId, onClose, locked, size = '', children }) {
  const ref = useDialogA11y({ onEscape: onClose, locked })
  return createPortal(
    <div className="pcq-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose() }}>
      <div ref={ref} className={`pcq-modal ${size}`} role="dialog" aria-modal="true" aria-labelledby={labelId} tabIndex={-1}>{children}</div>
    </div>,
    document.body,
  )
}

// "Payment is not correct": reason chips and the message the guardian will read.
function RejectForm({ item, draft, onBack, onNext, busy, error }) {
  const fee = pesoFromCentavos(item.feeCentavos)
  const [reason, setReason] = useState(() => draft?.reason || (item.proof.amountCentavos < item.feeCentavos ? 'amount_less' : 'receipt_unclear'))
  const [message, setMessage] = useState(() => draft?.message ?? OWNER_REJECT_REASONS.find((r) => r.code === reason).message(fee))
  const valid = validateOwnerReject({ reason, message })
  const pick = (r) => { setReason(r.code); setMessage(r.message(fee)) }
  return (
    <div className="pcq-reject">
      <div className="pcq-reject-head">
        <span className="pcq-ico"><Info size={22} aria-hidden="true" /></span>
        <div><h2 id="pcq-title">Payment is not correct</h2><p>{item.patientName} · {day(item.date)} · {pesoFromCentavos(item.proof.amountCentavos)} · {item.proof.methodLabel}</p></div>
      </div>
      <span className="pcq-label" id="pcq-reason">Reason</span>
      <div className="pcq-chips" role="radiogroup" aria-labelledby="pcq-reason">
        {OWNER_REJECT_REASONS.map((r) => <button key={r.code} type="button" role="radio" aria-checked={reason === r.code} className={reason === r.code ? 'on' : ''} onClick={() => pick(r)}>{r.label}</button>)}
      </div>
      <label className="pcq-label" htmlFor="pcq-msg">Message to the guardian</label>
      <textarea id="pcq-msg" rows={4} maxLength={REJECT_MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
      <p className="pcq-note"><RefreshCw size={15} aria-hidden="true" /> <span>The guardian is notified and can upload a new receipt. The time slot is held for <b>{REJECT_HOLD_HOURS} hours</b>. The therapist is not asked to respond while payment is being fixed.</span></p>
      {!valid.ok && <p className="pcq-error" role="alert">{valid.error}</p>}
      {error && <p className="pcq-error" role="alert">{error}</p>}
      <div className="pcq-actions end">
        <button type="button" className="pcq-btn" onClick={onBack} disabled={busy}>Back</button>
        <button type="button" className="pcq-btn soft" onClick={() => onNext({ reason, message })} disabled={!valid.ok || busy}>{busy ? 'Saving…' : 'Send rejection'}</button>
      </div>
    </div>
  )
}


const sessionText = (item) => `${day(item.date)} · ${fmt12(item.start)} to ${fmt12(item.end)}`
const Summary = ({ rows }) => (
  <dl className="pcq-summary">
    {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
  </dl>
)

// "Confirm this payment?" A last look before the therapist is asked to accept the booking.
function ConfirmSend({ item, busy, error, onCancel, onConfirm }) {
  return (
    <div className="pcq-reject">
      <div className="pcq-reject-head">
        <span className="pcq-ico green"><ShieldCheck size={22} aria-hidden="true" /></span>
        <div><h2 id="pcq-title">Confirm this payment?</h2><p>Check that the money reached your account first.</p></div>
      </div>
      <Summary rows={[
        ['Patient', item.patientName], ['Amount paid', pesoFromCentavos(item.proof.amountCentavos)], ['Method', item.proof.methodLabel],
        ['Reference no.', item.proof.referenceNo || 'Not given'], ['Session', sessionText(item)], ['Therapist', item.therapistName || '—'],
      ]} />
      <p className="pcq-note"><Info size={15} aria-hidden="true" /> <span>After you confirm, <b>{item.therapistName || 'the therapist'}</b> is asked to accept the booking.</span></p>
      {error && <p className="pcq-error" role="alert">{error}</p>}
      <div className="pcq-actions end">
        <button type="button" className="pcq-btn" onClick={onCancel} disabled={busy} data-autofocus>Cancel</button>
        <button type="button" className="pcq-btn primary" onClick={onConfirm} disabled={busy}>{busy ? 'Saving…' : <><Check size={17} aria-hidden="true" /> Yes, confirm payment</>}</button>
      </div>
    </div>
  )
}

// "Reject this payment?" Shows exactly what the guardian will read before it is sent.
function ConfirmReject({ item, draft, busy, error, onBack, onConfirm }) {
  const reason = OWNER_REJECT_REASONS.find((r) => r.code === draft.reason)
  return (
    <div className="pcq-reject">
      <div className="pcq-reject-head">
        <span className="pcq-ico"><Info size={22} aria-hidden="true" /></span>
        <div><h2 id="pcq-title">Reject this payment?</h2><p>The guardian will be asked to upload a new receipt.</p></div>
      </div>
      <Summary rows={[
        ['Patient', item.patientName], ['Amount paid', pesoFromCentavos(item.proof.amountCentavos)], ['Reference no.', item.proof.referenceNo || 'Not given'],
        ['Session', sessionText(item)], ['Reason', reason?.label || draft.reason],
      ]} />
      <div>
        <span className="pcq-label">Message to the guardian</span>
        <p className="pcq-quote">{draft.message}</p>
      </div>
      <p className="pcq-note"><RefreshCw size={15} aria-hidden="true" /> <span>The time slot is held for <b>{REJECT_HOLD_HOURS} hours</b> while the payment is being fixed.</span></p>
      {error && <p className="pcq-error" role="alert">{error}</p>}
      <div className="pcq-actions end">
        <button type="button" className="pcq-btn" onClick={onBack} disabled={busy} data-autofocus>Go back</button>
        <button type="button" className="pcq-btn soft" onClick={onConfirm} disabled={busy}>{busy ? 'Sending…' : 'Yes, send rejection'}</button>
      </div>
    </div>
  )
}

// Shown after the server accepted the decision.
function DecisionDone({ done, left, onNext, onClose }) {
  const { kind, item } = done
  const sent = kind === 'send'
  return (
    <div className="pcq-success" role="status">
      <span className={sent ? 'ok' : 'warn'}>{sent ? <Check size={34} strokeWidth={3} aria-hidden="true" /> : <RefreshCw size={30} aria-hidden="true" />}</span>
      <h2 id="pcq-title">{sent ? 'Payment confirmed' : 'Rejection sent'}</h2>
      <p>
        {sent
          ? <><b>{item.therapistName || 'The therapist'}</b> was asked to accept {item.patientName}&apos;s booking on {sessionText(item)}.</>
          : <>{item.patientName}&apos;s payment was sent back to the guardian, who can upload a new receipt. The time slot is held for {REJECT_HOLD_HOURS} hours.</>}
      </p>
      <p>{left > 0 ? `${left} more ${left === 1 ? 'payment needs' : 'payments need'} your check.` : 'All payments are checked.'}</p>
      <button type="button" className="pcq-btn primary" onClick={onNext} data-autofocus>{left > 0 ? 'Review next payment' : 'Done'}</button>
      {left > 0 && <button type="button" className="pcq-btn" onClick={onClose}>Close</button>}
    </div>
  )
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 760px)')
    if (!mq) return undefined
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

function ListItem({ r, kind, on, onPick, onKey }) {
  const money = kind === 'needs' ? r.proof.amountCentavos : r.amountCentavos
  return (
    <li>
      <button type="button" data-pay-id={r.id} className={on ? 'on' : ''} aria-current={on} onClick={() => onPick(r.id)} onKeyDown={onKey}>
        <Face name={r.patientName} />
        <span className="pcq-who"><strong>{r.patientName}</strong><em>{day(r.date)} · {fmt12(r.start)}</em></span>
        <span className="pcq-right"><b className="pcq-money">{money != null ? pesoFromCentavos(money) : ''}</b><Chip kind={kind === 'needs' ? 'needs' : r.outcome} who={kind === 'needs' && r.canReview === false ? r.handledBy : null} /></span>
      </button>
    </li>
  )
}

// "Payments to verify": everything in one window. Needs-check payments first, then the recently reviewed ones (read only).
//   Confirm payment  -> "Confirm this payment?" -> success; the therapist is asked to accept the booking
//   Reject           -> pick a reason (required) -> "Send rejection" -> "Reject this payment?" -> success
// Both update the list at once and select the next payment that needs a check.
export function VerifyPaymentModal({ items, reviewed = [], initialId, onClose, onDone }) {
  const narrow = useNarrow()
  const [selected, setSelected] = useState(initialId || null)
  const [mobileDetail, setMobileDetail] = useState(Boolean(initialId))
  const [rejecting, setRejecting] = useState(null) // { item, draft?, review? } review = the "Reject this payment?" step
  const [confirming, setConfirming] = useState(null) // the payment in "Confirm this payment?"
  const [done, setDone] = useState(null) // { kind: 'send' | 'reject', item } = the success dialog
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const listRef = useRef(null)

  const needsItem = items.find((r) => r.id === selected) || null
  const doneItem = !needsItem ? reviewed.find((r) => r.id === selected) || null : null
  const shown = needsItem || doneItem || (selected === null && !narrow ? items[0] || null : null)
  const shownKind = shown && shown === needsItem ? 'needs' : shown && (shown === doneItem) ? 'done' : shown ? 'needs' : null
  const pick = (id) => { setSelected(id); setError(''); setMobileDetail(true) }

  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const btns = [...(listRef.current?.querySelectorAll('button[data-pay-id]') || [])]
    const i = btns.indexOf(document.activeElement)
    const next = btns[Math.max(0, Math.min(btns.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (!next) return
    e.preventDefault(); next.focus(); setSelected(next.dataset.payId); setError('')
  }

  const act = async (kind, target, fn) => {
    setBusy(true); setError('')
    try {
      await fn()
      const next = items.find((r) => r.id !== target.id) || null
      setSelected(next ? next.id : null); setRejecting(null); setConfirming(null); setMobileDetail(Boolean(next) && narrow)
      setDone({ kind, item: target })
      await onDone(target.id)
    } catch (e) {
      setError(e.message || 'That did not work. Please try again.')
      if (e.code === 'ALREADY_DECIDED') onDone(null)
    } finally { setBusy(false) }
  }

  const failed = needsItem ? needsItem.checks.filter((c) => !c.ok) : []
  const allChecked = items.length === 0

  // One dialog at a time (each has its own focus trap): success, then the two confirmations, then the review window.
  if (done) {
    return (
      <Dialog key="done" labelId="pcq-title" onClose={() => setDone(null)}>
        <DecisionDone done={done} left={items.filter((r) => r.id !== done.item.id).length} onNext={() => setDone(null)} onClose={onClose} />
      </Dialog>
    )
  }

  if (confirming) {
    const cancel = () => { setConfirming(null); setError('') }
    return (
      <Dialog key="confirm" labelId="pcq-title" onClose={cancel} locked={busy}>
        <ConfirmSend item={confirming} busy={busy} error={error} onCancel={cancel}
          onConfirm={() => act('send', confirming, () => flowApi.verify(confirming.id))} />
      </Dialog>
    )
  }

  if (rejecting) {
    const { item, draft, review } = rejecting
    const closeReject = () => { setRejecting(null); setError('') }
    const backToForm = () => { setRejecting({ item, draft }); setError('') }
    return review ? (
      <Dialog key="reject-confirm" labelId="pcq-title" onClose={backToForm} locked={busy}>
        <ConfirmReject item={item} draft={draft} busy={busy} error={error} onBack={backToForm}
          onConfirm={() => act('reject', item, () => flowApi.reject(item.id, draft.reason, draft.message))} />
      </Dialog>
    ) : (
      <Dialog key="reject" labelId="pcq-title" onClose={closeReject}>
        <RejectForm item={item} draft={draft} error={error} busy={busy} onBack={closeReject}
          onNext={(next) => { setError(''); setRejecting({ item, draft: next, review: true }) }} />
      </Dialog>
    )
  }

  const detail = !shown ? (
    allChecked ? (
      <div className="pcq-allgood" role="status">
        <PaoPanda name="thumbsup" height={96} />
        <h3>All payments are checked</h3>
        <p>Nothing is waiting for you. New payments will show up here.</p>
      </div>
    ) : <p className="pcq-pick">Pick a payment from the list.</p>
  ) : shownKind === 'needs' ? (
    <>
      <div className="pcq-detail-scroll">
        <div className="pcq-person"><Face name={shown.patientName} /><div><h3>{shown.patientName}</h3><p>Booked {day(shown.requestedAt)}, {new Date(shown.requestedAt).getFullYear()}</p></div></div>
        <dl className="pcq-facts four">
          {[['Service', shown.service], ['Date', day(shown.date)], ['Time', `${fmt12(shown.start)} to ${fmt12(shown.end)}`], ['Therapist', shown.therapistName || '—']].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <div className="pcq-proof">
          <dl className="pcq-facts">
            {[['Method', shown.proof.methodLabel], ['Amount paid', pesoFromCentavos(shown.proof.amountCentavos)], ['Reference no.', shown.proof.referenceNo || 'Not given'], ['Paid at', stamp(shown.proof.paidAt)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <div className="pcq-receipt"><ReceiptThumb key={shown.proof.attemptId} url={shown.proof.receiptUrl} title={`${shown.patientName} receipt`} /></div>
        </div>
        <ul className="pcq-checks">
          {shown.checks.map((c) => <li key={c.id} className={c.ok ? 'ok' : 'warn'}>{c.ok ? <Check size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}<span>{c.ok ? (c.id === 'amount' ? 'Amount matches' : c.id === 'reference' ? 'Reference not used before' : 'Paid before the session') : c.label}<span className="pcq-sr">{c.ok ? ' (passed)' : ' (please check)'}</span></span></li>)}
        </ul>
        {error && <p className="pcq-error" role="alert">{error}</p>}
      </div>
      {shown.canReview === false ? (
        <div className="pcq-foot"><p>{shown.handledBy ? `${shown.handledBy}, the branch secretary, checks this payment.` : 'The branch secretary checks this payment.'} You can view it but not confirm or reject it.</p></div>
      ) : (
      <div className="pcq-foot">
        <button type="button" className="pcq-btn soft" onClick={() => setRejecting({ item: shown })} disabled={busy}>Reject</button>
        <p>After you confirm, the therapist is asked to accept the booking.</p>
        <button type="button" className="pcq-btn primary" disabled={busy || failed.length > 0} title={failed.length ? failed[0].label : undefined}
          onClick={() => { setError(''); setConfirming(shown) }}><Check size={18} aria-hidden="true" /> Confirm payment</button>
      </div>
      )}
    </>
  ) : (
    <div className="pcq-detail-scroll">
      <div className="pcq-person"><Face name={shown.patientName} /><div><h3>{shown.patientName}</h3><p>Booked {day(shown.requestedAt)}</p></div><Chip kind={shown.outcome} /></div>
      <dl className="pcq-facts four">
        {[['Service', shown.service], ['Date', day(shown.date)], ['Time', `${fmt12(shown.start)} to ${fmt12(shown.end)}`], ['Therapist', shown.therapistName || '—']].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <div className="pcq-proof">
        <dl className="pcq-facts">
          {[['Method', shown.methodLabel], ['Amount paid', shown.amountCentavos != null ? pesoFromCentavos(shown.amountCentavos) : '—'], ['Reference no.', shown.referenceNo || 'Not given'], ['Paid at', shown.paidAt ? stamp(shown.paidAt) : '—']].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {shown.receiptUrl && <div className="pcq-receipt"><ReceiptThumb key={shown.attemptId} url={shown.receiptUrl} title={`${shown.patientName} receipt`} /></div>}
      </div>
      <p className="pcq-reviewed">{shown.outcome === 'sent_back' ? 'Sent back' : 'Confirmed'}{shown.reviewedBy ? ` by ${shown.reviewedBy}` : ''}{shown.decidedAt ? ` on ${stamp(shown.decidedAt)}` : ''}.</p>
      {shown.rejectedReason && <p className="pcq-note"><Info size={15} aria-hidden="true" /> <span><b>Reason:</b> {shown.rejectedReason}</span></p>}
    </div>
  )

  const showList = !narrow || !mobileDetail
  const showDetail = !narrow || mobileDetail
  return (
    <Dialog key="review" labelId="pcq-title" onClose={onClose} size="xwide">
      <header className="pcq-head">
        {narrow && mobileDetail && <button type="button" className="pcq-x back" onClick={() => setMobileDetail(false)} aria-label="Back to the list"><ArrowLeft size={18} aria-hidden="true" /></button>}
        <h2 id="pcq-title">Payments to verify</h2>
        {items.length > 0 && <span className="pcq-count soft">{items.length} {items.length === 1 ? 'needs' : 'need'} your check</span>}
        <button type="button" className="pcq-x" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="pcq-body">
        {showList && (
          <div className="pcq-list" ref={listRef} aria-label="Payments">
            {items.length > 0 && <h3 className="pcq-cap">Needs your check</h3>}
            <ul>{[...items].sort(byPaid).map((r) => <ListItem key={r.id} r={r} kind="needs" on={shown?.id === r.id && shownKind === 'needs'} onPick={pick} onKey={onKey} />)}</ul>
            {reviewed.length > 0 && <h3 className="pcq-cap">Recently reviewed</h3>}
            <ul>{reviewed.map((r) => <ListItem key={r.id} r={r} kind="done" on={shown?.id === r.id && shownKind === 'done'} onPick={pick} onKey={onKey} />)}</ul>
          </div>
        )}
        {showDetail && <div className="pcq-detail">{detail}</div>}
      </div>
    </Dialog>
  )
}
