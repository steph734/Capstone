import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import { PAYMENT_MESSAGES } from '../utils/paymentMessages'
import {
  newKey, loadSaved, save, clearSaved, startBooking, createAttempt, getBookingState, cancelBooking, getStatus, submitQrDetails, confirmSent, submitProof, TERMINAL,
} from '../utils/bookingPayments'
import { apiGet } from '../utils/api'
import { manilaDateTime } from '../utils/receiptPdf'
import { prepareForUpload } from '../utils/receiptImage'
import { formatReference, validateReference } from '../../api/_lib/paymentProofRules'
import PendingVerification from './PendingVerification'
import PaymentProofStep, { proofProgress } from './payments/PaymentProofStep'
import ConfirmPaymentDetailsModal from './payments/ConfirmPaymentDetailsModal'
import SendingPaymentModal from './payments/SendingPaymentModal'
import usePaymentSubmit, { useLeaveGuard } from './payments/usePaymentSubmit'
import { buildSteps } from './payments/sendingSteps'
import { HANDOVER_MS } from './payments/sendingConfig'
import PaymentRecordedModal, { hoursLeft } from './payments/PaymentRecordedModal'
import useDialogA11y from './payments/useDialogA11y'
import './CheckoutModal.css'

// The online payment modal: GCash and Maya QR only (no cards, no Stripe). Two columns: the amount and what it is for on
// the left; the steps on the right:
//
//   select_method ("Scan and pay")  ->  proof ("Confirm payment")  ->  sending  ->  recorded
//
// Nothing here decides that a payment worked. A person at the clinic checks the receipt and confirms by hand; "recorded"
// only means "your proof was stored and sent for verification", never "paid".
// The QR codes and account names come from the server (GET /api/payment-methods, collection `payment_methods`).
// The slot is held by the SERVER for 15 minutes from the moment this modal opens (bookings-start.js); the timer shows that.
// See src/utils/bookingPayments.js and api/_lib/routes/bookings-*.js, payments-item.js.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const peso = (centavos) => '₱' + (Number(centavos || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Tab colours only mark GCash (blue) and Maya (green); no logos are used.
const METHOD_STYLE = { gcash: { dot: '#1D6BE8' }, maya: { dot: '#12A66A' } }
const STEP_LABELS = ['Scan and pay', 'Confirm payment']

const clinicTime = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const slotDateLabel = (d) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '')
const mmss = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

// Milliseconds left until `until` (null when there is no hold yet). Ticks every second.
function useRemaining(until) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return undefined
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [until])
  return until ? Math.max(0, new Date(until).getTime() - now) : null
}

/* ─────────────────────────  icons  ───────────────────────── */

const svg = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }
const CheckIcon = ({ size = 26, w = 3 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth={w} {...svg} aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>)
const XIcon = ({ size = 20, w = 2.4 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth={w} {...svg} aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>)
const ClockIcon = ({ size = 18 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2" {...svg} aria-hidden="true"><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></svg>)
const ArrowRightIcon = () => (<svg width="15" height="15" viewBox="0 0 24 24" strokeWidth="2.5" {...svg} aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>)

/* ─────────────────────────  left panel (never changes)  ───────────────────────── */

function OrderSummary({ total, forLabel, dateLabel, timeLabel, modeLabel }) {
  return (
    <aside className="ck-left" aria-label="Payment summary">
      <div>
        <div className="ck-eyebrow">Amount to pay</div>
        <div className="ck-amount">{peso(total)}</div>
      </div>
      <div className="ck-for">
        <div className="ck-eyebrow">For</div>
        <div className="ck-for-text">{forLabel}</div>
      </div>
      <div className="ck-when">
        {dateLabel && <div>{dateLabel}</div>}
        {timeLabel && <div>{timeLabel}</div>}
        {modeLabel && <div>{modeLabel}</div>}
      </div>
      <div className="ck-total"><span>Total</span><strong>{peso(total)}</strong></div>
    </aside>
  )
}

// "1 Scan and pay —— 2 Confirm payment". Finished steps show a check; the current one is bold with aria-current.
function StepHeader({ labels, current }) {
  return (
    <ol className="ck-steps" aria-label="Payment steps">
      {labels.map((l, i) => {
        const done = i < current
        const active = i === current
        return (
          <li key={l} className="ck-step" aria-current={active ? 'step' : undefined}>
            <span className={`ck-step-num ${done || active ? 'on' : ''}`}>{done ? <CheckIcon size={13} w={3.4} /> : i + 1}</span>
            <span className={`ck-step-label ${active ? 'active' : ''}`}>{l}{done && <span className="sr-only"> (done)</span>}</span>
            {i < labels.length - 1 && <span className="ck-step-line" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

function DetailList({ rows }) {
  return (
    <dl className="ck-details">
      {rows.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  )
}

const btnBase = 'inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] px-6 py-2.5 text-[15px] font-bold transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#234B3F]/40 disabled:cursor-not-allowed disabled:opacity-40'
const btnOutline = `${btnBase} border border-solid border-[#D5E2DC] bg-white text-[#234B3F] hover:bg-[#F4F8F6]`
const btnPrimary = `${btnBase} bg-[#234B3F] text-white hover:bg-[#1A3A30]`

/* ─────────────────────────  the state machine  ───────────────────────── */

function CheckoutBody({
  total, bookingBody, payer, sessionLabel, therapistLabel, patientName, summary,
  resumeSaved, onSuccess, onRedirect, onPickAnotherTime, onClose, onPhase, setBlocking, headingRef,
}) {
  const navigate = useNavigate()
  const [phase, setPhase] = useState(resumeSaved ? 'resuming' : 'select_method')
  const [methods, setMethods] = useState(null) // null = loading; [] = none enabled
  const [methodsError, setMethodsError] = useState('')
  const [tab, setTab] = useState(null) // 'gcash' | 'maya'
  const [busy, setBusy] = useState(false)
  const [selectError, setSelectError] = useState('')
  const [booking, setBooking] = useState(resumeSaved?.bookingId ? { id: resumeSaved.bookingId, token: resumeSaved.token } : null)
  const [result, setResult] = useState(null) // the server's view of the latest attempt
  const [failure, setFailure] = useState(null) // { code, message }
  const [attemptAt, setAttemptAt] = useState(null)
  const [qrBroken, setQrBroken] = useState(false)

  // QR proof (step 2)
  const [reference, setReference] = useState('')
  const [receipt, setReceipt] = useState(null) // File, kept in memory only: nothing is uploaded until "Yes, submit payment"
  const [proofError, setProofError] = useState({ message: '', retry: false })
  const [changeMode, setChangeMode] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const submitter = usePaymentSubmit() // owns the proof request: real progress, retries, abort, slow detection
  const [finished, setFinished] = useState(false) // the server confirmed; the modal ticks everything, then hands over
  const [notice, setNotice] = useState('') // a short toast
  const attemptedKey = useRef('') // an idempotency key that was already sent once: a retry asks the server first
  const [slotInfo, setSlotInfo] = useState(null) // { date, timeLabel, holdExpiresAt } from the server

  const alive = useRef(true)
  const holdKey = useRef(resumeSaved?.holdKey || newKey())
  const holdStarted = useRef(false)
  const methodRef = useRef(resumeSaved?.method || 'gcash')
  const qrAttempt = useRef(resumeSaved?.attemptId && resumeSaved?.method ? { id: resumeSaved.attemptId, method: resumeSaved.method } : null)
  const proofKey = useRef({ sig: '', key: '' })
  const proofControls = useRef(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const current = methods?.find((m) => m.type === tab) || null
  const qrMethod = current?.apiMethod || methodRef.current // gcash | paymaya (for the proof rules)
  const methodLabel = current?.label || (methodRef.current === 'paymaya' ? 'Maya' : 'GCash')
  const therapistName = 'the clinic' // who the payment proof goes to (a person there checks it)
  const amountPesos = total / 100
  const holdUntil = slotInfo?.holdExpiresAt || null
  const remaining = useRemaining(phase === 'select_method' ? holdUntil : null)

  // Page leaves are discouraged only while the proof is being sent.
  useEffect(() => { setBlocking(phase === 'sending') }, [phase, setBlocking])
  useLeaveGuard(phase === 'sending')
  useEffect(() => { if (!notice) return undefined; const t = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(t) }, [notice])

  // Focus moves to the new state's heading.
  useEffect(() => {
    if (phase === 'recorded' || phase === 'sending') return
    const el = headingRef.current || document.querySelector('[data-step-heading]')
    el?.focus()
  }, [phase, headingRef])

  const rememberSlot = useCallback((view) => {
    if (view?.booking) setSlotInfo({ date: view.booking.date, timeLabel: view.booking.timeLabel, holdExpiresAt: view.booking.holdExpiresAt })
  }, [])

  // The enabled GCash / Maya QR codes (from the clinic's payment_methods). GCash is selected first.
  useEffect(() => {
    let stop = false
    apiGet('/api/payment-methods')
      .then((d) => {
        if (stop) return
        const list = d.methods || []
        setMethods(list)
        setTab((t) => t || (resumeSaved?.method === 'paymaya' ? 'maya' : null) || list[0]?.type || null)
      })
      .catch(() => { if (!stop) { setMethods([]); setMethodsError('We could not load the payment methods. Please try again.') } })
    return () => { stop = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finish = useCallback((s) => {
    if (!alive.current || !s) return
    setResult(s)
    rememberSlot(s)
    if (s.status === 'succeeded') { clearSaved(); onRedirect?.(); return } // an older, already completed payment
    if (s.status === 'pending_verification') {
      if (s.hasReceipt) { setPhase('recorded'); return } // proof was stored
      save({ attemptId: s.attemptId, method: methodRef.current }) // an older attempt without proof: the old details screen
      setPhase('pending_verification')
    } else if (s.status === 'rejected') {
      methodRef.current = s.method || methodRef.current
      qrAttempt.current = { id: s.attemptId, method: s.method }
      setTab(s.method === 'paymaya' ? 'maya' : 'gcash')
      setPhase('proof') // "Payment not received": resubmit while the hold lasts
    } else {
      setFailure(s.failure || { code: 'unknown', message: PAYMENT_MESSAGES.unknown })
      setAttemptAt(new Date())
      setPhase('failed')
    }
  }, [onRedirect, rememberSlot])

  // Opened again after a refresh: ask the server where this booking and its payment are, and continue from there.
  useEffect(() => {
    if (!resumeSaved?.bookingId) return undefined
    let stop = false
    ;(async () => {
      try {
        const st = await getBookingState(resumeSaved.bookingId, resumeSaved.token)
        if (stop || !alive.current) return
        const a = st.attempt
        if (a) rememberSlot(a)
        if (!a || a.method === 'card') { setPhase('select_method'); return } // card payments are no longer offered
        methodRef.current = a.method || methodRef.current
        setTab(a.method === 'paymaya' ? 'maya' : 'gcash')
        qrAttempt.current = { id: a.attemptId, method: a.method }
        if (a.paymentStatus === 'awaiting_payment' && !TERMINAL.includes(a.status)) { setPhase(a.sentConfirmedAt ? 'proof' : 'select_method'); return }
        if (a.status === 'awaiting') { setPhase('select_method'); return }
        if (TERMINAL.includes(a.status)) { finish({ ...a, receivedByTherapist: true }); return }
        setPhase('select_method')
      } catch {
        if (stop) return
        clearSaved(); setBooking(null); setPhase('select_method')
        setSelectError('We could not find your earlier checkout, so please start again.')
      }
    })()
    return () => { stop = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Hold the time slot as soon as the modal opens (the SERVER sets the 15 minutes). Same key = same booking, never two.
  const holdSlot = async () => {
    const started = await startBooking(bookingBody, holdKey.current)
    const token = started.accessToken || loadSaved()?.token
    if (!token) throw Object.assign(new Error(PAYMENT_MESSAGES.unknown), { code: 'unknown' })
    const b = { id: started.bookingId, token }
    setBooking(b)
    setSlotInfo((old) => ({ ...(old || {}), holdExpiresAt: started.holdExpiresAt || old?.holdExpiresAt || null }))
    save({ bookingId: b.id, token, holdKey: holdKey.current, sessionLabel, therapistLabel, patientName, merchantName: summary?.forLabel, total })
    return b
  }
  useEffect(() => {
    if (resumeSaved?.bookingId || holdStarted.current) return
    holdStarted.current = true
    ;(async () => {
      try { await holdSlot() } catch (err) {
        if (!alive.current) return
        if (err.code === 'SLOT_NO_LONGER_AVAILABLE' || err.code === 'SLOT_TAKEN') { setFailure({ code: 'slot_taken', message: err.message }); setAttemptAt(new Date()); setPhase('failed') } else setSelectError(err.message || PAYMENT_MESSAGES.unknown)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The timer reached zero: give the slot back and ask the patient to choose a time again.
  const expiredRef = useRef(false)
  useEffect(() => {
    if (phase !== 'select_method' || remaining !== 0 || expiredRef.current) return
    expiredRef.current = true
    const s = loadSaved()
    if (s?.bookingId && s?.token) cancelBooking(s.bookingId, s.token).catch(() => {})
    clearSaved()
    setPhase('expired')
  }, [phase, remaining])

  /* ── "I have paid": make sure there is an attempt for the chosen wallet, then record that the money was sent ── */
  const iHavePaid = async () => {
    setSelectError('')
    if (!current || !booking) { setSelectError('Your slot is still being held. Please wait a moment and try again.'); return }
    setBusy(true)
    try {
      if (!qrAttempt.current || qrAttempt.current.method !== current.apiMethod) {
        const attempt = await createAttempt(booking.id, booking.token, { method: current.apiMethod, idempotencyKey: newKey(), payer })
        qrAttempt.current = { id: attempt.attemptId, method: current.apiMethod }
        rememberSlot(attempt)
        save({ attemptId: attempt.attemptId, method: current.apiMethod })
      }
      methodRef.current = current.apiMethod
      await confirmSent(qrAttempt.current.id, booking.token)
      setPhase('proof')
    } catch (err) {
      if (!alive.current) return
      if (err.code === 'SLOT_NO_LONGER_AVAILABLE' || err.code === 'SLOT_TAKEN') { setFailure({ code: 'slot_taken', message: err.message }); setAttemptAt(new Date()); setPhase('failed') }
      else if (err.code === 'HOLD_EXPIRED') { clearSaved(); setPhase('expired') }
      else setSelectError(err.message || PAYMENT_MESSAGES.unknown)
    } finally { if (alive.current) setBusy(false) }
  }

  /* ── proof -> (confirm dialog) -> sending -> recorded ── */
  const proofOk = validateReference(reference, qrMethod).ok && Boolean(receipt)
  const submitNow = async () => {
    setShowConfirm(false)
    setProofError({ message: '', retry: false }); setNotice('')
    if (!qrAttempt.current || !booking || !receipt) return
    // One key per set of inputs: a retry of the SAME details can never make a second record; edited details get a new key.
    const sig = `${validateReference(reference, qrMethod).digits}|${receipt.name}|${receipt.size}|${changeMode}`
    if (proofKey.current.sig !== sig) proofKey.current = { sig, key: newKey() }
    const key = proofKey.current.key
    const checkFirst = attemptedKey.current === key // sent before (cancelled / failed): ask the server before sending again
    attemptedKey.current = key
    const attemptId = qrAttempt.current.id
    const token = booking.token
    setFinished(false)
    setPhase('sending')
    const out = await submitter.run({
      fileSize: receipt.size, checkFirst,
      submit: async ({ signal, onProgress }) => submitProof(attemptId, token, { reference, file: await prepareForUpload(receipt), key, change: changeMode, signal, onProgress }),
      checkStatus: () => getStatus(attemptId, token),
    })
    if (!alive.current) return

    if (out.ok) {
      const view = { ...out.view, receivedByTherapist: out.alreadyRecorded ? true : Boolean(out.view?.receivedByTherapist) }
      setFinished(true) // ring to 100 %, every step ticked
      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      await sleep(reduced ? 0 : HANDOVER_MS)
      if (!alive.current) return
      setResult(view); rememberSlot(view); setChangeMode(false); setFinished(false); setPhase('recorded')
      onSuccess?.({ paymentStatus: 'proof_submitted', method: view.methodLabel, dateLabel: manilaDateTime(view.proofSubmittedAt), referenceNo: null, appointmentId: view.booking?.appointmentId, amount: view.amount, therapist: view.booking?.therapist, referenceLast4: view.referenceLast4 })
      return
    }

    // Not recorded: back to the proof step with everything kept.
    setPhase('proof')
    const focusContinue = () => setTimeout(() => document.querySelector('[data-proof-continue]')?.focus(), 0)
    if (out.cancelled) { setNotice('Upload cancelled. Your details are still here.'); focusContinue(); return }
    if (out.timedOut) { setProofError({ message: out.message, retry: true, timedOut: true }); focusContinue(); return }
    if (out.code === 'HOLD_EXPIRED') { setFailure({ code: 'HOLD_EXPIRED', message: out.message }); setAttemptAt(new Date()); setPhase('failed'); return }
    setProofError({ message: out.message || PAYMENT_MESSAGES.unknown, retry: Boolean(out.retry) || out.code === 'unknown' })
    if (out.code === 'REFERENCE_ALREADY_USED' || out.code === 'INVALID_REFERENCE') setTimeout(() => proofControls.current?.focusReference?.(), 0)
    else focusContinue()
  }

  // Changing proof after it was recorded (while it has not been verified yet).
  const startChangeProof = () => {
    if (result?.reference) setReference(formatReference(result.reference, qrMethod))
    setReceipt(null); setChangeMode(true); setProofError({ message: '', retry: false }); setPhase('proof')
  }

  const closeFinished = () => { clearSaved(); onRedirect?.() }

  // Tell the shell which state we are in, so its close button / Esc / backdrop do the right thing.
  const hasQrHold = Boolean(booking)
  useEffect(() => { onPhase?.(phase, { hasQrHold, holdUntil }) }, [phase, hasQrHold, holdUntil, onPhase])

  /* ── an OLDER attempt: optional reference / screenshot (the form lives in PendingVerification.jsx) ── */
  const sendQrDetails = async ({ reference: ref, screenshot }) => {
    if (!result?.attemptId || !booking) throw new Error('We could not find your payment. Please refresh and try again.')
    const view = await submitQrDetails(result.attemptId, booking.token, { reference: ref, screenshot })
    setResult(view)
  }

  const heading = (text) => (<h2 ref={headingRef} tabIndex={-1} className="ck-title" data-step-heading>{text}</h2>)

  /* ───────── SENDING + RECORDED: their own windows, over the page. The checkout dialog is hidden by the shell. ───────── */
  if (phase === 'sending' || phase === 'recorded') {
    const modeLabel = summary?.modeLabel || ''
    return createPortal(
      phase === 'sending' ? (
        <SendingPaymentModal
          state={submitter.state.mode} startedAt={submitter.state.startedAt} uploadPercent={submitter.state.uploadPercent} finished={finished}
          steps={buildSteps(submitter.state, { methodLabel, amount: amountPesos, fileName: receipt?.name, therapist: therapistName, notified: finished ? Boolean(submitter.state.status === 'done') : true })}
          therapist={therapistName} onKeepWaiting={() => {}} onCancel={submitter.cancel}
        />
      ) : (
        result && <PaymentRecordedModal view={{ ...result, sessionType: modeLabel }} onDone={closeFinished} onChangeProof={startChangeProof} />
      ),
      document.body,
    )
  }

  /* ───────── an older attempt that has no proof yet ───────── */
  if (phase === 'pending_verification') {
    return (
      <PendingVerification
        attempt={result}
        isMaya={methodRef.current === 'paymaya' || result?.method === 'paymaya'}
        fallbackSession={sessionLabel}
        fallbackTherapist={therapistLabel}
        headingRef={headingRef}
        onSend={sendQrDetails}
        onDone={closeFinished}
      />
    )
  }

  /* ───────── TIME IS UP ───────── */
  if (phase === 'expired') {
    return (
      <div className="ck-state">
        <span className="ck-state-icon warn"><ClockIcon size={30} /></span>
        {heading('Time is up')}
        <p className="ck-lead">Time is up. Choose your time again. Your slot was released, so nobody is charged and nothing was booked.</p>
        <button type="button" className={`${btnPrimary} w-full`} onClick={() => { clearSaved(); onPickAnotherTime?.() }}>Choose your time again</button>
      </div>
    )
  }

  /* ───────── FAILED (soft orange, never red) ───────── */
  if (phase === 'failed') {
    const slotLost = ['slot_taken', 'SLOT_TAKEN', 'SLOT_NO_LONGER_AVAILABLE', 'HOLD_EXPIRED'].includes(failure?.code)
    const retryable = !slotLost && Boolean(booking || loadSaved()?.bookingId)
    const supportMessage = `Payment for ${peso(total)} (${methodLabel}) on ${manilaDateTime(attemptAt)} was not completed.`
    const goSupport = (e) => {
      e.preventDefault()
      navigate(`/help?new=1&subject=${encodeURIComponent('Payment problem')}&message=${encodeURIComponent(supportMessage)}`)
    }
    return (
      <div className="ck-state">
        <span className="ck-state-icon warn"><ClockIcon size={30} /></span>
        {heading(slotLost ? 'That time is no longer available' : 'We could not continue')}
        <p className="ck-lead">{slotLost ? 'Your session was not booked.' : 'Your session is not booked yet.'}</p>
        <div className="ck-warnbox"><strong>What happened</strong><p>{failure?.message || PAYMENT_MESSAGES.unknown}</p></div>
        <DetailList rows={[['Method', methodLabel], ['Amount', peso(total)], ['When', manilaDateTime(attemptAt)]]} />
        <div className="ck-actions">
          {slotLost
            ? <button type="button" className={`${btnPrimary} w-full`} onClick={() => { clearSaved(); onPickAnotherTime?.() }}>Pick another time</button>
            : <button type="button" className={`${btnPrimary} w-full`} onClick={() => { setSelectError(''); setPhase('select_method') }} disabled={!retryable && !booking}>Try again</button>}
        </div>
        <p className="ck-small">Sent money already? <a href="/help" onClick={goSupport} className="ck-link">Contact support</a> and we will check it for you.</p>
      </div>
    )
  }

  /* ───────── PROOF = step 2, "Confirm payment" (restyled in the next build step) ───────── */
  if (phase === 'proof') {
    const done = proofProgress(qrMethod, reference, receipt)
    const left = hoursLeft(holdUntil)
    const rejected = result?.paymentStatus === 'rejected' ? (result.rejectedReason || '') : undefined
    const banner = slotInfo?.date && (
      <div className="mt-4 flex items-center gap-3 rounded-xl bg-[#E8F6EF] px-3 py-2.5">
        <CalendarDays size={20} className="shrink-0 text-[#234B3F]" aria-hidden="true" />
        <span className="block min-w-0 flex-1 text-left">
          <span className="block text-sm font-bold text-slate-800">Your time slot is reserved</span>
          <span className="block truncate text-xs text-slate-500">{slotDateLabel(slotInfo.date)} · {slotInfo.timeLabel}</span>
        </span>
        {holdUntil && <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-[#234B3F]" title={`Until ${clinicTime(holdUntil)}`}>Held {left} hrs</span>}
      </div>
    )
    return (
      <div className="flex flex-col">
        <StepHeader labels={STEP_LABELS} current={1} />
        <PaymentProofStep
          method={qrMethod} reference={reference} onReference={(v) => { setReference(v); setProofError({ message: '', retry: false }) }}
          file={receipt} onFile={(f) => { setReceipt(f); setProofError({ message: '', retry: false }) }}
          holdBanner={banner} rejectedReason={rejected} controls={proofControls}
          error={proofError.message}
        />
        {proofError.retry && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={btnOutline} onClick={submitNow} disabled={!proofOk}>Try again</button>
            {proofError.timedOut && <button type="button" className={btnOutline} onClick={() => navigate(`/help?new=1&subject=${encodeURIComponent('Payment proof not sending')}`)}>Contact support</button>}
          </div>
        )}
        <div className="mt-6 flex items-center justify-between gap-3">
          <button type="button" className={btnOutline} onClick={() => setPhase('select_method')}>Back</button>
          <div className="flex items-center gap-3">
            <span className={`text-xs font-bold ${done === 2 ? 'text-[#1E8A5A]' : 'text-[#E0701A]'}`} aria-hidden="true">{done} of 2 required done</span>
            <button type="button" data-proof-continue className={btnPrimary} onClick={() => setShowConfirm(true)} disabled={!proofOk}>Continue<ArrowRightIcon /></button>
          </div>
        </div>
        {notice && createPortal(<div role="status" aria-live="polite" className="fixed bottom-6 left-1/2 z-[1300] -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-xl">{notice}</div>, document.body)}
        {showConfirm && createPortal(
          <ConfirmPaymentDetailsModal
            methodLabel={methodLabel} amount={amountPesos} therapist={therapistName}
            referenceDisplay={formatReference(reference, qrMethod)} file={receipt}
            onBack={() => setShowConfirm(false)}
            onEdit={() => { setShowConfirm(false); setTimeout(() => proofControls.current?.focusReference?.(), 0) }}
            onChange={() => { setShowConfirm(false); proofControls.current?.chooseFile?.() }}
            onSubmit={submitNow}
          />,
          document.body,
        )}
      </div>
    )
  }

  /* ───────── STEP 1: SCAN AND PAY ───────── */
  const loading = phase === 'resuming' || methods === null
  const none = methods !== null && methods.length === 0
  const qrReady = !loading && !none && current

  if (none) {
    return (
      <div className="ck-state">
        <StepHeader labels={STEP_LABELS} current={0} />
        <span className="ck-state-icon warn"><ClockIcon size={30} /></span>
        {heading('Online payment is not available')}
        <p className="ck-lead">{methodsError || 'Online payment is not available. Pay at the clinic.'}</p>
        <button type="button" className={`${btnOutline} w-full`} onClick={onClose}>Back</button>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <StepHeader labels={STEP_LABELS} current={0} />
      <h2 ref={headingRef} tabIndex={-1} className="sr-only" data-step-heading>Scan and pay with GCash or Maya</h2>

      <div className="ck-tabs" role="tablist" aria-label="Payment method">
        {(methods || [{ type: 'gcash', label: 'GCash' }, { type: 'maya', label: 'Maya' }]).map((m) => (
          <button
            key={m.type} type="button" role="tab" aria-selected={tab === m.type} disabled={loading}
            className={`ck-tab ${tab === m.type ? 'active' : ''}`}
            onClick={() => { setTab(m.type); setSelectError(''); setQrBroken(false) }}
          >
            <span className="ck-dot" style={{ background: METHOD_STYLE[m.type]?.dot }} aria-hidden="true" />{m.label}
          </button>
        ))}
      </div>

      <div className="ck-qrcard" role="tabpanel" aria-label={`${methodLabel} QR code`}>
        <div className="ck-qr" style={{ borderColor: METHOD_STYLE[tab]?.dot || '#D5E2DC' }}>
          {qrReady && !qrBroken
            ? <img src={current.qrUrl} alt={`${current.label} QR code`} onError={() => setQrBroken(true)} />
            : <span className="ck-qr-empty">{qrBroken ? 'The QR code could not be loaded.' : 'Loading…'}</span>}
        </div>
        <div className="ck-qr-info">
          <div className="ck-eyebrow">Send exactly</div>
          <div className="ck-send">{peso(total)}</div>
          {current?.accountName && (
            <>
              <div className="ck-account-label">Account name</div>
              <div className="ck-account">{current.accountName}</div>
            </>
          )}
          <ol className="ck-howto" style={{ '--ck-accent': METHOD_STYLE[tab]?.dot }}>
            <li>Open {methodLabel} and tap Scan QR.</li>
            <li>Scan this code and send the exact amount.</li>
            <li>Take a screenshot of the receipt.</li>
          </ol>
        </div>
      </div>

      <div className="ck-timer" role="timer" aria-live="off">
        <ClockIcon size={17} />
        <span>
          {remaining === null
            ? 'Holding your slot…'
            : <>Your slot is held for <b>{mmss(remaining)}</b>. Pay before the timer ends.</>}
        </span>
      </div>

      <p className="ck-manual">This is checked by a person at the clinic. Your booking is confirmed only after they verify the payment.</p>

      {selectError && <p role="alert" className="ck-error">{selectError}</p>}

      <div className="ck-footer">
        <button type="button" className={btnOutline} onClick={onClose} disabled={busy}>Back</button>
        <button type="button" className={`${btnPrimary} flex-1`} onClick={iHavePaid} disabled={busy || !qrReady || !booking}>
          {busy ? 'Saving…' : 'I have paid'}
        </button>
      </div>
    </div>
  )
}

/* ─────────────────────────  "Leave payment?"  ───────────────────────── */

function LeaveDialog({ until, onStay, onLeave }) {
  const ref = useDialogA11y({ onEscape: onStay })
  return createPortal(
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-900/60 p-4" onMouseDown={onStay}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="lp-title" aria-describedby="lp-desc" tabIndex={-1} onMouseDown={(e) => e.stopPropagation()} className="ck-leave w-full max-w-[400px] rounded-2xl bg-white p-6 text-slate-800 shadow-2xl outline-none [color-scheme:light]">
        <h2 id="lp-title" className="m-0 text-xl font-extrabold">Leave payment?</h2>
        <p id="lp-desc" className="mt-2 text-sm text-slate-600">{until ? `Your time slot stays reserved until ${clinicTime(until)}.` : 'Your time slot stays reserved for now.'} You can come back and finish your payment before then.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-autofocus onClick={onStay} className={btnPrimary}>Stay</button>
          <button type="button" onClick={onLeave} className={btnOutline}>Leave</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/* ─────────────────────────  modal shell  ───────────────────────── */

export default function CheckoutModal({
  open,
  onClose,
  merchantName = 'TherapyPro',
  lineItems = [],
  amountCentavos,
  summary,
  bookingBody,
  payer,
  sessionLabel,
  therapistLabel,
  patientName,
  resume = false,
  onSuccess,
  onRedirect,
  onPickAnotherTime,
}) {
  const computedTotal = useMemo(() => lineItems.reduce((sum, li) => sum + li.unitCentavos * (li.qty || 1), 0), [lineItems])
  const total = amountCentavos ?? computedTotal
  const [blocking, setBlocking] = useState(false)
  const [phase, setPhase] = useState('select_method')
  const [info, setInfo] = useState({ hasQrHold: false, holdUntil: null })
  const [leaveAsk, setLeaveAsk] = useState(false)
  const [instance, setInstance] = useState(0)
  const dialogRef = useRef(null)
  const headingRef = useRef(null)
  // Resume a saved checkout when the page asked for it, OR when it is for this very slot (a patient who left the checkout and pressed
  // "Continue to payment" again must not be blocked by their own held slot).
  const resumeSaved = useMemo(() => {
    if (!open) return null
    const saved = loadSaved()
    if (!saved?.bookingId) return resume ? saved : null
    return resume || (saved.sessionLabel === sessionLabel && saved.therapistLabel === therapistLabel) ? saved : null
  }, [open, resume]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (open) setInstance((n) => n + 1) }, [open]) // a fresh state machine every time it opens
  const onPhase = useCallback((p, i) => { setPhase(p); setInfo((old) => (old.hasQrHold === i.hasQrHold && old.holdUntil === i.holdUntil ? old : i)) }, [])

  // One place decides what "close" means in each state:
  //   sending                   nothing (the window stays until the server answered)
  //   recorded                  go to the appointment (the payment proof is already recorded)
  //   a held slot, not finished ask "Leave payment?"; leaving keeps the slot reserved so the patient can come back
  //   otherwise                 give the held time slot back, then close
  const handleClose = useCallback(async () => {
    if (phase === 'sending') return
    if (phase === 'pending_verification' || phase === 'recorded') { clearSaved(); onRedirect?.(); return }
    if (info.hasQrHold && ['select_method', 'proof'].includes(phase)) { setLeaveAsk(true); return }
    const s = loadSaved()
    if (s?.bookingId && s?.token) await cancelBooking(s.bookingId, s.token).catch(() => {})
    clearSaved()
    onClose?.()
  }, [phase, info, onClose, onRedirect])

  // Background does not scroll while the modal is open.
  useEffect(() => {
    if (!open) return undefined
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])

  // Esc closes (except while sending); Tab stays inside the window. Dialogs on top of this one stop Esc before it gets here.
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape' && !blocking) { e.preventDefault(); handleClose() }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const f = [...dialogRef.current.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"]), iframe')].filter((el) => el.offsetParent !== null)
      if (!f.length) return
      const first = f[0], last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, blocking, handleClose])

  if (!open) return null

  const saved = resumeSaved
  const labels = {
    total: saved?.total ?? total,
    sessionLabel: saved?.sessionLabel || sessionLabel,
    therapistLabel: saved?.therapistLabel || therapistLabel,
    patientName: saved?.patientName || patientName,
    merchantName: saved?.merchantName || merchantName,
  }
  // The left panel. The booking page sends the pieces; a resumed checkout falls back to the saved labels.
  const [dateFallback, timeFallback] = String(labels.sessionLabel || '').split(' · ')
  const panel = {
    forLabel: summary?.forLabel || labels.merchantName,
    dateLabel: summary?.dateLabel || dateFallback || '',
    timeLabel: summary?.timeLabel || timeFallback || '',
    modeLabel: summary?.modeLabel ?? 'Online session',
  }

  const bodyProps = {
    total: labels.total, bookingBody, payer, sessionLabel: labels.sessionLabel, therapistLabel: labels.therapistLabel, patientName: labels.patientName,
    summary: panel, resumeSaved: saved, onSuccess, onRedirect, onPickAnotherTime,
    onClose: handleClose, onPhase, setBlocking, headingRef,
  }
  // While the proof is being sent, and after it was recorded, the page shows ONLY those windows (the checkout stays mounted, hidden, so nothing is lost).
  const hideDialog = phase === 'sending' || phase === 'recorded'

  return (
    <div className="ck-backdrop" style={hideDialog ? { display: 'none' } : undefined} onMouseDown={() => { if (!blocking) handleClose() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Online payment"
        aria-busy={blocking}
        className="ck-dialog"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {!blocking && (
          <button type="button" onClick={handleClose} aria-label="Close" className="ck-close"><XIcon size={20} /></button>
        )}
        <OrderSummary total={labels.total} forLabel={panel.forLabel} dateLabel={panel.dateLabel} timeLabel={panel.timeLabel} modeLabel={panel.modeLabel} />
        <div className={`ck-right ${blocking ? 'pointer-events-none' : ''}`}>
          <CheckoutBody key={instance} {...bodyProps} />
        </div>
      </div>
      {leaveAsk && <LeaveDialog until={info.holdUntil} onStay={() => setLeaveAsk(false)} onLeave={() => { setLeaveAsk(false); onClose?.() }} />}
    </div>
  )
}
