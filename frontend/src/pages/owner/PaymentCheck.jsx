import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, Info, RefreshCw, ShieldCheck, X } from 'lucide-react'
import ReceiptThumb from '../../components/requests/ReceiptThumb'
import useDialogA11y from '../../components/payments/useDialogA11y'
import { flowApi } from '../../utils/bookingFlowApi'
import { OWNER_REJECT_REASONS, REJECT_HOLD_HOURS, REJECT_MESSAGE_MAX, pesoFromCentavos, validateOwnerReject } from '../../../api/_lib/bookingFlowRules'
import './PaymentCheck.css'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
const stamp = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not given')
const clock = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '')
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const Face = ({ name }) => <span className="pcq-face" aria-hidden="true">{initials(name)}</span>

const OUTCOME = {
  sent: ['Sent to therapist', 'ok'],
  confirmed: ['Confirmed', 'ok'],
  declined: ['Therapist declined', 'warn'],
  sent_back: ['Sent back to guardian', 'warn'],
}

// The "Payments to verify" panel above the appointments table. It stays on the page after a payment is reviewed:
// the ones still waiting come first, then the recently reviewed ones with what happened to them.
export function PaymentQueuePanel({ items, reviewed = [], onReview }) {
  if (!items.length && !reviewed.length) return null
  return (
    <section className="pcq-panel" aria-label="Payments to verify">
      <header>
        <ShieldCheck size={20} aria-hidden="true" />
        <h2>Payments to verify</h2>
        {items.length
          ? <span className="pcq-count">{items.length} {items.length === 1 ? 'needs' : 'need'} your check</span>
          : <span className="pcq-count done">All checked</span>}
        <p>After you confirm a payment, the therapist is asked to accept the booking.</p>
      </header>
      <ul>
        {items.map((r) => (
          <li key={r.id}>
            <Face name={r.patientName} />
            <span className="pcq-who"><strong>{r.patientName}</strong><em>{day(r.date)} · {fmt12(r.start)}</em></span>
            <span className="pcq-service">{r.service}</span>
            <span className="pcq-who"><strong>{r.proof.methodLabel}</strong><em>Paid {clock(r.proof.paidAt)}</em></span>
            <b className="pcq-money">{pesoFromCentavos(r.proof.amountCentavos)}</b>
            <span className="pcq-flag">● Check payment</span>
            <button type="button" className="pcq-btn primary" onClick={() => onReview(r.id)}>Review payment <ChevronRight size={16} aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
      {reviewed.length > 0 && (
        <>
          <h3 className="pcq-sub">Recently reviewed</h3>
          <ul aria-label="Recently reviewed payments">
            {reviewed.map((r) => {
              const [label, tone] = OUTCOME[r.outcome] || OUTCOME.sent
              return (
                <li key={r.id} className="pcq-done">
                  <Face name={r.patientName} />
                  <span className="pcq-who"><strong>{r.patientName}</strong><em>{day(r.date)} · {fmt12(r.start)}</em></span>
                  <span className="pcq-service">{r.service}</span>
                  <span className="pcq-who"><strong>{r.methodLabel}</strong><em>{r.paidAt ? `Paid ${clock(r.paidAt)}` : 'Reviewed'}</em></span>
                  <b className="pcq-money">{r.amountCentavos != null ? pesoFromCentavos(r.amountCentavos) : ''}</b>
                  <span className={`pcq-flag ${tone}`}>{tone === 'ok' ? '✓ ' : '● '}{label}</span>
                  <span className="pcq-when">{r.decidedAt ? stamp(r.decidedAt) : ''}</span>
                </li>
              )
            })}
          </ul>
        </>
      )}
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
function RejectForm({ item, draft, onBack, onNext }) {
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
      <div className="pcq-actions end">
        <button type="button" className="pcq-btn" onClick={onBack}>Back</button>
        <button type="button" className="pcq-btn soft" onClick={() => onNext({ reason, message })} disabled={!valid.ok}>Send back to guardian</button>
      </div>
    </div>
  )
}

const Summary = ({ rows }) => <dl className="pcq-summary">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
const summaryOf = (item) => [['Patient', item.patientName], ['Session', `${day(item.date)} · ${fmt12(item.start)}`], ['Amount', pesoFromCentavos(item.proof.amountCentavos)], ['Method', item.proof.methodLabel], ['Reference', item.proof.referenceNo || 'Not given']]

// "Are you sure?" before anything is saved.
function Confirm({ title, text, rows, children, confirmLabel, tone, busy, error, onConfirm, onCancel }) {
  return (
    <Dialog labelId="pcq-confirm" onClose={onCancel} locked={busy}>
      <div className="pcq-reject">
        <div className="pcq-reject-head">
          <span className={`pcq-ico ${tone === 'primary' ? 'green' : ''}`}>{tone === 'primary' ? <ShieldCheck size={22} aria-hidden="true" /> : <Info size={22} aria-hidden="true" />}</span>
          <div><h2 id="pcq-confirm">{title}</h2><p>{text}</p></div>
        </div>
        <Summary rows={rows} />
        {children}
        {error && <p className="pcq-error" role="alert">{error}</p>}
        <div className="pcq-actions end">
          <button type="button" className="pcq-btn" onClick={onCancel} disabled={busy} data-autofocus>Cancel</button>
          <button type="button" className={`pcq-btn ${tone}`} onClick={onConfirm} disabled={busy}>{busy ? 'Saving…' : confirmLabel}</button>
        </div>
      </div>
    </Dialog>
  )
}

function Success({ kind, item, left, onDone }) {
  const sent = kind === 'send'
  return (
    <Dialog labelId="pcq-success" onClose={onDone}>
      <div className="pcq-success" role="status">
        <span className={sent ? 'ok' : 'warn'}>{sent ? <Check size={34} strokeWidth={3} aria-hidden="true" /> : <RefreshCw size={30} aria-hidden="true" />}</span>
        <h2 id="pcq-success">{sent ? 'Sent to the therapist' : 'Sent back to the guardian'}</h2>
        <p>{sent
          ? `The payment is confirmed. ${item.therapistName || 'The therapist'} was asked to accept ${item.patientName}'s appointment.`
          : `${item.patientName}'s guardian was notified and can upload a new receipt. The time slot is held for ${REJECT_HOLD_HOURS} hours.`}</p>
        <button type="button" className="pcq-btn primary" onClick={onDone} data-autofocus>{left > 0 ? `Next payment (${left} left)` : 'Done'}</button>
      </div>
    </Dialog>
  )
}

// "Verify payment": every pending payment on the left, the selected one on the right.
//   Send to therapist        -> confirm -> success
//   Payment is not correct   -> reason + message -> confirm -> success
export function VerifyPaymentModal({ items, initialId, onClose, onDone }) {
  const [selected, setSelected] = useState(initialId)
  const [step, setStep] = useState(null) // null | { name: 'confirmSend' | 'reject' | 'confirmReject' | 'success', item, draft?, kind?, left? }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const item = items.find((r) => r.id === selected) || items[0]

  const go = (next) => { setError(''); setStep(next) }
  const act = async (kind, target, fn) => {
    setBusy(true); setError('')
    try {
      await fn()
      setStep({ name: 'success', kind, item: target, left: items.filter((r) => r.id !== target.id).length })
    } catch (e) {
      setError(e.message || 'That did not work. Please try again.')
      if (e.code === 'ALREADY_DECIDED') onDone(null, items.length)
    } finally { setBusy(false) }
  }
  // The finished payment leaves the list only after the Owner has read the result.
  const finish = () => {
    const { item: done, left } = step
    const i = items.findIndex((r) => r.id === done.id)
    const rest = items.filter((r) => r.id !== done.id)
    setStep(null); setSelected(rest[Math.min(Math.max(i, 0), rest.length - 1)]?.id)
    onDone(done.id, left)
  }

  if (step?.name === 'success') return <Success key="success" kind={step.kind} item={step.item} left={step.left} onDone={finish} />
  if (step?.name === 'confirmSend') {
    const target = step.item
    return (
      <Confirm key="confirmSend" title="Send to therapist?" tone="primary" confirmLabel="Yes, send to therapist" busy={busy} error={error}
        text={`This confirms the payment is correct. ${target.therapistName || 'The therapist'} will be asked to accept the booking.`}
        rows={summaryOf(target)} onCancel={() => go(null)} onConfirm={() => act('send', target, () => flowApi.verify(target.id))} />
    )
  }
  if (step?.name === 'reject') {
    return (
      <Dialog key="reject" labelId="pcq-title" onClose={() => go(null)}>
        <RejectForm item={step.item} draft={step.draft} onBack={() => go(null)} onNext={(draft) => go({ name: 'confirmReject', item: step.item, draft })} />
      </Dialog>
    )
  }
  if (step?.name === 'confirmReject') {
    const { item: target, draft } = step
    return (
      <Confirm key="confirmReject" title="Send back to the guardian?" tone="soft" confirmLabel="Yes, send back" busy={busy} error={error}
        text={`The guardian is asked for a new receipt. The slot is held for ${REJECT_HOLD_HOURS} hours.`}
        rows={[...summaryOf(target).slice(0, 3), ['Reason', OWNER_REJECT_REASONS.find((r) => r.code === draft.reason)?.label]]}
        onCancel={() => go({ name: 'reject', item: target, draft })}
        onConfirm={() => act('reject', target, () => flowApi.reject(target.id, draft.reason, draft.message))}>
        {draft.message && <div><span className="pcq-label">Message to the guardian</span><p className="pcq-quote">{draft.message}</p></div>}
      </Confirm>
    )
  }

  if (!item) return null
  return (
    <Dialog key="review" labelId="pcq-title" onClose={onClose} size="wide">
      <header className="pcq-head"><h2 id="pcq-title">Verify payment</h2><button type="button" className="pcq-x" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button></header>
      <div className="pcq-body">
        <ul className="pcq-list" aria-label="Pending payments">
          {items.map((r) => (
            <li key={r.id}>
              <button type="button" className={r.id === item.id ? 'on' : ''} aria-current={r.id === item.id} onClick={() => { setSelected(r.id); setError('') }}>
                <Face name={r.patientName} />
                <span className="pcq-who"><strong>{r.patientName}</strong><em>{day(r.date)} · {fmt12(r.start)}</em></span>
                <b className="pcq-money">{pesoFromCentavos(r.proof.amountCentavos)}</b>
              </button>
            </li>
          ))}
        </ul>
        <div className="pcq-detail">
          <dl className="pcq-facts">
            {[['Patient', item.patientName], ['Guardian', item.guardianName || '—'], ['Service', item.service], ['Therapist', item.therapistName || '—'], ['Branch', item.branch], ['Date', day(item.date)], ['Time', `${fmt12(item.start)} – ${fmt12(item.end)}`], ['Requested', stamp(item.requestedAt)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <div className="pcq-proof">
            <ReceiptThumb key={item.proof.attemptId} url={item.proof.receiptUrl} title={`${item.patientName} receipt`} />
            <dl className="pcq-facts">
              {[['Method', item.proof.methodLabel], ['Reference', item.proof.referenceNo || 'Not given'], ['Amount sent', pesoFromCentavos(item.proof.amountCentavos)], ['Paid', stamp(item.proof.paidAt)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </div>
          <h3 className="pcq-label">Owner checklist</h3>
          <ul className="pcq-checks">
            {item.checks.map((c) => <li key={c.id} className={c.ok ? 'ok' : 'warn'}>{c.ok ? <Check size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}<span>{c.label}<span className="pcq-sr">{c.ok ? ' (passed)' : ' (please check)'}</span></span></li>)}
          </ul>
          <div className="pcq-actions">
            <button type="button" className="pcq-btn soft" onClick={() => go({ name: 'reject', item })}>Payment is not correct</button>
            <button type="button" className="pcq-btn primary" onClick={() => go({ name: 'confirmSend', item })}>Send to therapist</button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
