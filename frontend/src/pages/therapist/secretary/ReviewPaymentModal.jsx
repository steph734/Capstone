import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, ShieldCheck, X } from 'lucide-react'
import ReceiptThumb from '../../../components/requests/ReceiptThumb'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import { flowApi } from '../../../utils/bookingFlowApi'
import { OWNER_REJECT_REASONS, REJECT_MESSAGE_MAX, pesoFromCentavos } from '../../../../api/_lib/bookingFlowRules'
import './secretary.css'
import PaoPanda from '../../../components/PaoPanda'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const fmt12 = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '' }
const stamp = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not given')

// "₱1,200.50" / "200" -> whole centavos, or null when it is not a clean amount.
export function toCentavos(text) {
  const clean = String(text || '').replace(/[₱,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null
  return Math.round(Number(clean) * 100)
}

// Whatever is typed gets the peso sign in front automatically; the sign is dropped again when the box is emptied.
export const withPeso = (text) => { const t = String(text || '').replace(/[^\d.,]/g, ''); return t ? `₱${t}` : '' }

// The message the parent reads. Wrong amounts say exactly how much was received and what is missing.
export function parentMessage(code, { received, expected }) {
  if (code === 'amount_less' && received != null) return `We received ${pesoFromCentavos(received)} but the session costs ${pesoFromCentavos(expected)}. Please send the remaining ${pesoFromCentavos(expected - received)} and upload the new receipt.`
  if (code === 'amount_more' && received != null) return `We received ${pesoFromCentavos(received)} but the session costs ${pesoFromCentavos(expected)}. Please contact the clinic about the extra ${pesoFromCentavos(received - expected)} and upload the correct receipt.`
  return OWNER_REJECT_REASONS.find((r) => r.code === code)?.message(pesoFromCentavos(expected)) || ''
}

// Review payment (mockups 529 and 530): receipt on the left, details and the amount check on the right.
// The amount the secretary types is compared here AND again by the server; Confirm is off until it matches and the box is ticked.
export default function ReviewPaymentModal({ item, onClose, onConfirmed, onRejected }) {
  const expected = item.feeCentavos
  const ref = useDialogA11y({ onEscape: onClose })
  const [amountText, setAmountText] = useState('')
  const [checked, setChecked] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ask, setAsk] = useState(null) // 'confirm' | 'reject': the "are you sure" step before anything is sent

  const received = toCentavos(amountText)
  const entered = amountText.trim() !== ''
  const matches = received === expected
  const mismatch = entered && received !== null && !matches
  const invalid = entered && received === null
  const showReject = rejecting || mismatch
  const autoReason = mismatch ? (received < expected ? 'amount_less' : 'amount_more') : ''
  const code = reason || autoReason || 'receipt_unclear'
  const message = useMemo(() => (code === 'other' ? note.trim() : parentMessage(code, { received: mismatch ? received : null, expected })), [code, note, mismatch, received, expected])

  const run = async (fn, done) => {
    setBusy(true); setError('')
    try { await fn(); await done() } catch (e) { setError(e.message || 'That did not work. Please try again.'); if (e.code === 'ALREADY_DECIDED') onRejected?.(null) } finally { setBusy(false) }
  }
  const doConfirm = () => run(() => flowApi.verify(item.id, received), () => onConfirmed(item))
  const doReject = () => run(() => flowApi.reject(item.id, code, message.slice(0, REJECT_MESSAGE_MAX)), () => onRejected(item))

  const p = item.proof
  return createPortal(
    <div className="spy-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div ref={ref} className="spy-modal" role="dialog" aria-modal="true" aria-labelledby="spy-review-title" tabIndex={-1}>
        <header className="spy-modal-head">
          <span className="spy-tile"><ShieldCheck size={20} aria-hidden="true" /></span>
          <div><h2 id="spy-review-title">Review payment</h2><p>Check the receipt against the session price</p></div>
          <span className="spy-chip warn">Needs check</span>
          <button type="button" className="spy-x" onClick={onClose} aria-label="Close" disabled={busy}><X size={18} aria-hidden="true" /></button>
        </header>

        <div className="spy-modal-body">
          <aside className="spy-receipt">
            <div className="spy-receipt-card">
              <ReceiptThumb key={p.attemptId} url={p.receiptUrl} title={`${item.patientName} receipt`} />
            </div>
          </aside>

          <section className="spy-detail">
            <dl className="spy-facts">
              {[['Patient', item.patientName], ['Session', item.service], ['Date', `${day(item.date)} · ${fmt12(item.start)}`], ['Method', p.methodLabel], ['Reference no.', p.referenceNo || 'Not given'], ['Submitted', stamp(p.paidAt)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>

            <div className="spy-amounts">
              <div><span className="spy-label">Expected</span><div className="spy-money-box">{pesoFromCentavos(expected)}</div></div>
              <div>
                <label className="spy-label" htmlFor="spy-amount">Amount on receipt</label>
                <input id="spy-amount" className={`spy-money-input${mismatch || invalid ? ' bad' : matches ? ' good' : ''}`} inputMode="decimal" autoComplete="off" placeholder="₱0.00" value={amountText}
                  onChange={(e) => { setAmountText(withPeso(e.target.value)); setChecked(false); setReason(''); setError('') }} disabled={busy} data-autofocus />
              </div>
            </div>

            {invalid && <p className="spy-msg bad" role="alert"><AlertCircle size={16} aria-hidden="true" /> Type the amount as a number, for example 300 or 300.00.</p>}
            {matches && !rejecting && <p className="spy-msg good" role="status"><Check size={16} aria-hidden="true" /> Amount matches the session price.</p>}
            {mismatch && <p className="spy-msg bad" role="alert"><X size={16} aria-hidden="true" /> {received < expected ? `Short by ${pesoFromCentavos(expected - received)}` : `Over by ${pesoFromCentavos(received - expected)}`}. The amount does not match the session price.</p>}

            {!showReject && (
              <label className="spy-check">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={!matches || busy} />
                <span>I checked the amount, reference number and date on the receipt.</span>
              </label>
            )}

            {showReject && (
              <div className="spy-reject">
                <label className="spy-label" htmlFor="spy-reason">Reason for rejecting</label>
                <select id="spy-reason" value={code} onChange={(e) => setReason(e.target.value)} disabled={busy}>
                  {OWNER_REJECT_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                </select>
                {code === 'other' && <textarea rows={3} maxLength={REJECT_MESSAGE_MAX} placeholder="Write a short message for the parent" value={note} onChange={(e) => setNote(e.target.value)} />}
                {message && <p className="spy-preview"><b>The parent will see:</b> &quot;{message}&quot;</p>}
              </div>
            )}

            {error && <p className="spy-msg bad" role="alert"><AlertCircle size={16} aria-hidden="true" /> {error}</p>}

            <div className="spy-actions">
              {showReject ? (
                <>
                  <button type="button" className="spy-btn" onClick={() => { setRejecting(false); setReason(''); setAmountText(''); setError('') }} disabled={busy}>Cancel</button>
                  <button type="button" className="spy-btn danger" onClick={() => setAsk('reject')} disabled={busy || !message}><X size={16} aria-hidden="true" /> {busy ? 'Sending…' : 'Reject payment'}</button>
                </>
              ) : (
                <>
                  <button type="button" className="spy-btn soft-danger" onClick={() => setRejecting(true)} disabled={busy}>Reject</button>
                  <button type="button" className="spy-btn primary" onClick={() => setAsk('confirm')} disabled={busy || !matches || !checked}><Check size={16} aria-hidden="true" /> {busy ? 'Saving…' : 'Confirm payment'}</button>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      {ask && (
        <AskDialog
          tone={ask}
          busy={busy}
          error={error}
          title={ask === 'confirm' ? 'Confirm this payment?' : 'Reject this payment?'}
          body={ask === 'confirm'
            ? `${pesoFromCentavos(expected)} from ${item.patientName} will be marked as paid. ${item.therapistName || 'The therapist'} is told to accept or decline the booking.`
            : `The parent is told: "${message}" They can send a new receipt.`}
          yes={ask === 'confirm' ? 'Yes, confirm' : 'Yes, reject'}
          onNo={() => { if (!busy) { setAsk(null); setError('') } }}
          onYes={ask === 'confirm' ? doConfirm : doReject}
        />
      )}
    </div>,
    document.body,
  )
}

// The small "are you sure" dialog that sits on top of the review modal.
function AskDialog({ tone, title, body, yes, busy, error, onNo, onYes }) {
  const ref = useDialogA11y({ onEscape: onNo })
  return createPortal(
    <div className="spy-backdrop top" onMouseDown={(e) => { if (e.target === e.currentTarget) onNo() }}>
      <div ref={ref} className="spy-modal spy-ask" role="alertdialog" aria-modal="true" aria-labelledby="spy-ask-title" tabIndex={-1}>
        <span className={`spy-ask-ico ${tone}`}>{tone === 'confirm' ? <Check size={26} aria-hidden="true" /> : <X size={26} aria-hidden="true" />}</span>
        <h2 id="spy-ask-title">{title}</h2>
        <p className="spy-sub">{body}</p>
        {error && <p className="spy-msg bad" role="alert"><AlertCircle size={16} aria-hidden="true" /> {error}</p>}
        <div className="spy-actions even">
          <button type="button" className="spy-btn" onClick={onNo} disabled={busy} data-autofocus>Go back</button>
          <button type="button" className={`spy-btn ${tone === 'confirm' ? 'primary' : 'danger'}`} onClick={onYes} disabled={busy}>{busy ? 'Saving…' : yes}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// "Payment rejected": what the parent was told and what happens next.
export function PaymentRejectedPopup({ item, onBack, onNext, hasNext }) {
  const ref = useDialogA11y({ onEscape: onBack })
  return createPortal(
    <div className="spy-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onBack() }}>
      <div ref={ref} className="spy-modal spy-confirmed" role="dialog" aria-modal="true" aria-labelledby="spy-rej-title" tabIndex={-1}>
        <span className="spy-ask-ico reject"><X size={30} aria-hidden="true" /></span>
        <h2 id="spy-rej-title">Payment rejected</h2>
        <p className="spy-sub">{item.patientName}&apos;s receipt was sent back. Nothing was confirmed.</p>
        <ul className="spy-steps">
          <li><span className="done"><Check size={14} aria-hidden="true" /></span><div><b>Parent notified</b><small>They got the reason in the app and can upload a new receipt.</small></div></li>
          <li><span className="wait" /><div><b>Waiting for a new receipt</b><small>It will show up in To verify again once they send it.</small></div></li>
        </ul>
        <div className="spy-actions even">
          <button type="button" className="spy-btn" onClick={onBack} data-autofocus>Back to payments</button>
          {hasNext && <button type="button" className="spy-btn primary" onClick={onNext}>Next payment</button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// "Payment confirmed" (mockup 533): what happened and what comes next.
export function PaymentConfirmedPopup({ item, onBack, onNext, hasNext }) {
  const ref = useDialogA11y({ onEscape: onBack })
  const first = (item.therapistName || 'the therapist').split(' ')[0]
  return createPortal(
    <div className="spy-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onBack() }}>
      <div ref={ref} className="spy-modal spy-confirmed" role="dialog" aria-modal="true" aria-labelledby="spy-done-title" tabIndex={-1}>
        <PaoPanda name="thumbsup" height={96} />
        <h2 id="spy-done-title">Payment confirmed</h2>
        <p className="spy-sub">{pesoFromCentavos(item.proof.amountCentavos)} from {item.patientName} matches the session price.</p>
        <ul className="spy-steps">
          <li><span className="done"><Check size={14} aria-hidden="true" /></span><div><b>Payment checked</b><small>You confirmed it just now.</small></div></li>
          <li><span className="done"><Check size={14} aria-hidden="true" /></span><div><b>Therapist notified</b><small>{item.therapistName || 'The therapist'} got an email and an app notification.</small></div></li>
          <li><span className="wait" /><div><b>Waiting for {first} to accept</b><small>The parent is told once they answer. If they do not reply in 24 hours, the Owner is alerted.</small></div></li>
        </ul>
        <div className="spy-actions even">
          <button type="button" className="spy-btn" onClick={onBack} data-autofocus>Back to payments</button>
          {hasNext && <button type="button" className="spy-btn primary" onClick={onNext}>Next payment</button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
