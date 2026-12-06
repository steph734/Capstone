import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { authFetch, getSessionToken } from '../utils/session'
import { prepareForUpload } from '../utils/receiptImage'
import { formatReference, validateReference } from '../../api/_lib/paymentProofRules'
import PaymentProofStep from './payments/PaymentProofStep'
import useDialogA11y from './payments/useDialogA11y'
import './CheckoutModal.css'

// The Owner pays the clinic's TherapyPro plan by GCash or Maya QR (no cards, no Stripe). Same two-column window as the
// patient's booking checkout (it shares CheckoutModal.css).
//
//   scan ("Scan and pay")  ->  confirm ("Confirm payment")  ->  sent
//
// The QR codes are TherapyPro's, read from the server (GET /api/owner/subscription/payment-methods), never the clinic's
// and never written into this file. The amount also comes from the server: the plan price is read from the database.
// Nothing here activates a plan: a person at TherapyPro checks the receipt first (see api/_lib/routes/subscription-qr.js).
const STEP_LABELS = ['Scan and pay', 'Confirm payment']
const METHOD_STYLE = { gcash: { dot: '#1D6BE8' }, maya: { dot: '#12A66A' } }
const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const mmss = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

const svg = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }
const CheckIcon = ({ size = 13, w = 3.4 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth={w} {...svg} aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>)
const XIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2.4" {...svg} aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>)
const ClockIcon = ({ size = 18 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2" {...svg} aria-hidden="true"><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></svg>)

const btnBase = 'inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] px-6 py-2.5 text-[15px] font-bold transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#234B3F]/40 disabled:cursor-not-allowed disabled:opacity-40'
const btnOutline = `${btnBase} border border-solid border-[#D5E2DC] bg-white text-[#234B3F] hover:bg-[#F4F8F6]`
const btnPrimary = `${btnBase} bg-[#234B3F] text-white hover:bg-[#1A3A30]`

function StepHeader({ current }) {
  return (
    <ol className="ck-steps" aria-label="Payment steps">
      {STEP_LABELS.map((l, i) => {
        const done = i < current
        const active = i === current
        return (
          <li key={l} className="ck-step" aria-current={active ? 'step' : undefined}>
            <span className={`ck-step-num ${done || active ? 'on' : ''}`}>{done ? <CheckIcon /> : i + 1}</span>
            <span className={`ck-step-label ${active ? 'active' : ''}`}>{l}{done && <span className="sr-only"> (done)</span>}</span>
            {i < STEP_LABELS.length - 1 && <span className="ck-step-line" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

function Summary({ amount, planName, period }) {
  const long = period === 'yearly'
  return (
    <aside className="ck-left" aria-label="Payment summary">
      <div>
        <div className="ck-eyebrow">Amount to pay</div>
        <div className="ck-amount">{amount == null ? '—' : peso(amount)}</div>
      </div>
      <div>
        <div className="ck-eyebrow">For</div>
        <div className="ck-for-text">{planName ? `TherapyPro ${planName} plan` : 'TherapyPro plan'}</div>
      </div>
      <div className="ck-when">
        <div>{long ? 'Yearly, 12 months' : 'Monthly, 1 month'}</div>
        <div>Starts on payment</div>
        <div>Renews by your choice</div>
      </div>
      <div className="ck-total"><span>Total</span><strong>{amount == null ? '—' : peso(amount)}</strong></div>
    </aside>
  )
}

export default function PlatformPaymentModal({ planId, period, onClose, onSent }) {
  const [info, setInfo] = useState(null) // { methods, plan, amount, windowSeconds }
  const [loadError, setLoadError] = useState('')
  const [step, setStep] = useState('scan') // scan | confirm | sent
  const [tab, setTab] = useState('gcash')
  const [qrBroken, setQrBroken] = useState(false)
  const [deadline, setDeadline] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [reference, setReference] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controls = useRef(null)

  const load = useCallback(async () => {
    setInfo(null); setLoadError(''); setStep('scan'); setError(''); setQrBroken(false)
    try {
      const data = await authFetch('/api/owner/subscription/payment-methods', { query: { plan: planId, period } })
      setInfo(data)
      setTab((t) => (data.methods.some((m) => m.type === t) ? t : data.methods[0].type))
      setDeadline(Date.now() + (data.windowSeconds || 900) * 1000)
    } catch (e) { setLoadError(e.message || 'Could not open the payment window. Please try again.') }
  }, [planId, period])
  useEffect(() => { load() }, [load])

  // The timer is a reminder; the server never relies on it. Stops once the proof is being sent.
  useEffect(() => {
    if (!deadline || step === 'sent') return undefined
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [deadline, step])
  const remaining = deadline ? Math.max(0, deadline - now) : null
  const expired = remaining === 0 && step !== 'sent'

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  const close = () => { if (!busy) onClose(step === 'sent') }
  const ref = useDialogA11y({ onEscape: close, locked: busy })

  const current = info?.methods.find((m) => m.type === tab)
  const apiMethod = current?.apiMethod || 'gcash'
  const methodLabel = current?.label || 'GCash'
  const proofOk = Boolean(current) && validateReference(reference, apiMethod).ok && Boolean(receipt)

  const send = async () => {
    setError(''); setBusy(true)
    try {
      const form = new FormData()
      const file = await prepareForUpload(receipt)
      form.append('plan', planId); form.append('period', period); form.append('method', apiMethod); form.append('reference', reference)
      form.append('receipt', file, file.name || 'receipt')
      const res = await fetch('/api/owner/subscription/qr', { method: 'POST', headers: { Authorization: `Bearer ${getSessionToken()}` }, body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'We could not send your payment. Please try again.')
      onSent?.(data.payment)
      setStep('sent')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  let body
  if (loadError) {
    body = (
      <div className="ck-state">
        <StepHeader current={0} />
        <h2 className="ck-title">Payment is not available</h2>
        <p className="ck-lead">{loadError}</p>
        <div className="ck-actions">
          <button type="button" className={btnOutline} onClick={() => onClose(false)}>Back</button>
          <button type="button" className={`${btnPrimary} flex-1`} onClick={load}>Try again</button>
        </div>
      </div>
    )
  } else if (!info) {
    body = (<div className="ck-state"><StepHeader current={0} /><p className="ck-lead" role="status">Opening your payment…</p></div>)
  } else if (expired) {
    body = (
      <div className="ck-state">
        <span className="ck-state-icon warn"><ClockIcon size={30} /></span>
        <h2 className="ck-title">Time is up</h2>
        <p className="ck-lead">This payment request has closed. If you already sent money, do not send it again: tell us the reference number and we will check it. Otherwise, start a new payment.</p>
        <button type="button" className={`${btnPrimary} w-full`} onClick={() => { setReference(''); setReceipt(null); load() }}>Start a new payment</button>
      </div>
    )
  } else if (step === 'sent') {
    body = (
      <div className="ck-state">
        <span className="ck-state-icon warn"><ClockIcon size={30} /></span>
        <h2 className="ck-title">Payment under review</h2>
        <p className="ck-lead">We received your {methodLabel} payment details. Your {info.plan.name} plan starts as soon as TherapyPro confirms the payment. Until then your current plan stays.</p>
        <button type="button" className={`${btnPrimary} w-full`} onClick={() => onClose(true)}>Back to subscription</button>
      </div>
    )
  } else if (step === 'confirm') {
    body = (
      <div className="flex flex-col">
        <StepHeader current={1} />
        <PaymentProofStep method={apiMethod} reference={reference} onReference={(v) => { setReference(v); setError('') }} file={receipt} onFile={(f) => { setReceipt(f); setError('') }} controls={controls} error={error} verifier="TherapyPro" />
        {proofOk && <p className="ck-manual">Reference {formatReference(reference, apiMethod)} will be checked before your plan starts.</p>}
        <div className="ck-footer">
          <button type="button" className={btnOutline} onClick={() => setStep('scan')} disabled={busy}>Back</button>
          <button type="button" className={`${btnPrimary} flex-1`} onClick={send} disabled={!proofOk || busy}>{busy ? 'Sending…' : 'Submit for verification'}</button>
        </div>
      </div>
    )
  } else {
    body = (
      <div className="flex flex-col">
        <StepHeader current={0} />
        <h2 tabIndex={-1} className="sr-only">Scan and pay with GCash or Maya</h2>
        <div className="ck-tabs" role="tablist" aria-label="Payment method">
          {info.methods.map((m) => (
            <button key={m.type} type="button" role="tab" aria-selected={tab === m.type} className={`ck-tab ${tab === m.type ? 'active' : ''}`}
              onClick={() => { setTab(m.type); setQrBroken(false); setReference('') }}>
              <span className="ck-dot" style={{ background: METHOD_STYLE[m.type]?.dot }} aria-hidden="true" />{m.label}
            </button>
          ))}
        </div>
        <div className="ck-qrcard" role="tabpanel" aria-label={`${methodLabel} QR code`}>
          <div className="ck-qr" style={{ borderColor: METHOD_STYLE[tab]?.dot || '#D5E2DC' }}>
            {!qrBroken ? <img src={current.qrUrl} alt={`${methodLabel} QR code for TherapyPro`} onError={() => setQrBroken(true)} /> : <span className="ck-qr-empty">The QR code could not be loaded.</span>}
          </div>
          <div className="ck-qr-info">
            <div className="ck-eyebrow">Send exactly</div>
            <div className="ck-send">{peso(info.amount)}</div>
            {current.accountName && (<><div className="ck-account-label">Account name</div><div className="ck-account">{current.accountName}</div></>)}
            <ol className="ck-howto" style={{ '--ck-accent': METHOD_STYLE[tab]?.dot }}>
              <li>Open {methodLabel} and tap Scan QR.</li>
              <li>Scan this code and send the exact amount.</li>
              <li>Take a screenshot of the receipt.</li>
            </ol>
          </div>
        </div>
        <div className="ck-timer" role="timer" aria-live="off">
          <ClockIcon size={17} />
          <span>Your payment request is open for <b>{mmss(remaining ?? 0)}</b>. Pay before it ends.</span>
        </div>
        <div className="ck-footer">
          <button type="button" className={btnOutline} onClick={() => onClose(false)}>Back</button>
          <button type="button" className={`${btnPrimary} flex-1`} onClick={() => { setError(''); setStep('confirm') }}>I have paid</button>
        </div>
      </div>
    )
  }

  return createPortal(
    <div className="ck-backdrop" onMouseDown={close}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Plan payment" aria-busy={busy} className="ck-dialog" onMouseDown={(e) => e.stopPropagation()}>
        {!busy && <button type="button" onClick={close} aria-label="Close" className="ck-close"><XIcon /></button>}
        <Summary amount={info?.amount} planName={info?.plan?.name} period={period} />
        <div className="ck-right">{body}</div>
      </div>
    </div>,
    document.body,
  )
}
