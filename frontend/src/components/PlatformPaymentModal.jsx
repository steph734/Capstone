import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { authFetch, getSessionToken } from '../utils/session'
import { prepareForUpload } from '../utils/receiptImage'
import { formatReference, validateReference } from '../../api/_lib/paymentProofRules'
import PaymentProofStep from './payments/PaymentProofStep'
import useDialogA11y from './payments/useDialogA11y'
import { StepHeader, PaySummary, MethodTiles, QrCard, HoldLine, ClockIcon, XIcon } from './payments/PayParts'
import './CheckoutModal.css'

// The Owner pays the clinic's TherapyPro plan by GCash or Maya QR (no cards, no Stripe). Same two-column window as the
// patient's booking checkout (it shares CheckoutModal.css).
//
//   scan ("Scan and pay")  ->  confirm ("Confirm payment")  ->  sent
//
// The QR codes are TherapyPro's, read from the server (GET /api/owner/subscription/payment-methods), never the clinic's
// and never written into this file. The amount also comes from the server: the plan price is read from the database.
// Nothing here activates a plan: a person at TherapyPro checks the receipt first (see api/_lib/routes/subscription-qr.js).
const btnBase = 'inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] px-6 py-2.5 text-[15px] font-bold transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#234B3F]/40 disabled:cursor-not-allowed disabled:opacity-40'
const btnOutline = `${btnBase} border border-solid border-[#D5E2DC] bg-white text-[#234B3F] hover:bg-[#F4F8F6]`
const btnPrimary = `${btnBase} bg-[#234B3F] text-white hover:bg-[#1A3A30]`

export default function PlatformPaymentModal({ planId, period, onClose, onSent }) {
  const [info, setInfo] = useState(null) // { methods, plan, amount, windowSeconds }
  const [loadError, setLoadError] = useState('')
  const [step, setStep] = useState('scan') // scan | confirm | sent
  const [tab, setTab] = useState('gcash')
  const [deadline, setDeadline] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [reference, setReference] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controls = useRef(null)

  const load = useCallback(async () => {
    setInfo(null); setLoadError(''); setStep('scan'); setError('')
    try {
      const data = await authFetch('/api/owner/subscription/payment-methods', { query: { plan: planId, period } })
      if (!data.methods?.length) throw new Error('Online payment is not available.')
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
        <PaymentProofStep method={apiMethod} reference={reference} onReference={(v) => { setReference(v); setError('') }} file={receipt} onFile={(f) => { setReceipt(f); setError('') }} controls={controls} error={error} verifier="TherapyPro" amount={info.amount} note="A person checks this. Your plan starts only after they verify the payment." />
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
        <h2 tabIndex={-1} className="ck-title">Choose how to pay</h2>
        <MethodTiles methods={info.methods} value={tab} onChange={(t) => { setTab(t); setReference('') }} />
        <QrCard key={tab} method={tab} label={methodLabel} qrUrl={current.qrUrl} accountName={current.accountName} amount={info.amount} alt={`${methodLabel} QR code for TherapyPro`} />
        <HoldLine text="Payment request open for" ms={remaining ?? 0} />
        <div className="ck-footer">
          <button type="button" className={btnOutline} onClick={() => onClose(false)}>Back</button>
          <button type="button" className={`${btnPrimary} flex-1`} onClick={() => { setError(''); setStep('confirm') }}>Continue</button>
        </div>
      </div>
    )
  }

  return createPortal(
    <div className="ck-backdrop" onMouseDown={close}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Plan payment" aria-busy={busy} className="ck-dialog" onMouseDown={(e) => e.stopPropagation()}>
        {!busy && <button type="button" onClick={close} aria-label="Close" className="ck-close"><XIcon /></button>}
        <PaySummary
          amount={info?.amount} forLabel={info?.plan?.name ? `TherapyPro ${info.plan.name} plan` : 'TherapyPro plan'}
          detail={period === 'yearly' ? 'Yearly, 12 months' : 'Monthly, 1 month'}
          itemLabel={info?.plan?.name ? `${info.plan.name} plan (${period === 'yearly' ? 'Yearly' : 'Monthly'})` : 'Plan'}
        />
        <div className="ck-right">{body}</div>
      </div>
    </div>,
    document.body,
  )
}
