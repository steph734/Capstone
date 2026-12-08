import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Info, RefreshCw, Send, ChevronRight, Check, Calendar, Clock } from 'lucide-react'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import { Avatar } from './ui'
import { apptApi } from './api'
import './rescheduleModals.css'

// Reschedule appointment, in three steps: reason, confirm, sent. The guardian then picks the new time.
export const REASONS = [
  ['emergency', 'Emergency', 'Something urgent came up'],
  ['illness', 'Illness', 'Not well enough to hold the session'],
  ['schedule_conflict', 'Schedule conflict', 'Another clinic duty or training'],
  ['room_unavailable', 'Room or equipment unavailable', ''],
  ['other', 'Other', ''],
]
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
const range = (a, b) => { const x = clock(a), y = clock(b); return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)} to ${y}` : `${x} to ${y}` }

function Frame({ labelId, className = '', onClose, locked, children }) {
  const ref = useDialogA11y({ onEscape: onClose, locked })
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev } }, [])
  return createPortal(
    <div className="rs-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose() }}>
      <div ref={ref} className={`rs-card ${className}`} role="dialog" aria-modal="true" aria-labelledby={labelId} tabIndex={-1}>{children}</div>
    </div>,
    document.body,
  )
}

export default function RescheduleRequestModals({ appt, onClose, onSent }) {
  const [step, setStep] = useState(1)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(null)
  const done = useRef(false)
  const guardian = sent?.guardianName || appt.guardianName || 'The guardian'
  const label = REASONS.find(([k]) => k === reason)?.[1]
  const needMessage = reason === 'other' && !message.trim()
  const close = () => { if (busy) return; if (done.current) onSent(sent); else onClose() }

  const submit = async () => {
    setBusy(true); setError('')
    try { const out = await apptApi.requestReschedule(appt.id, { reasonCode: reason, message }); done.current = true; setSent(out); setStep(3) } catch (e) {
      setError(e.status ? e.message : 'You are offline. Connect to the internet to send the request.')
    } finally { setBusy(false) }
  }

  if (step === 3) {
    return (
      <Frame key="done" labelId="rs-done" className="small center" onClose={close}>
        <span className="rs-icon ok" aria-hidden="true"><Check size={34} /></span>
        <h2 id="rs-done" className="rs-title">Reschedule request sent</h2>
        <p className="rs-sub">{sent.email === 'sent' ? `${guardian} was emailed and will choose a new time. We will notify you as soon as they do.` : `The request is saved, but the email could not be sent. Use More, then Resend email. ${guardian} also sees it on next sign in.`}</p>
        <div className="rs-line"><b>{appt.patientName} · {day(appt.date)}</b><span className="rs-chip">Reschedule requested</span></div>
        <div className="rs-actions"><button type="button" className="rs-btn" onClick={close} data-autofocus>Done</button></div>
      </Frame>
    )
  }
  if (step === 2) {
    return (
      <Frame key="confirm" labelId="rs-confirm" className="small" onClose={close} locked={busy}>
        <span className="rs-icon warn" aria-hidden="true"><RefreshCw size={30} /></span>
        <h2 id="rs-confirm" className="rs-title center">Send reschedule request?</h2>
        <p className="rs-sub center">{appt.patientName} · {day(appt.date)} · {clock(appt.start)}</p>
        <div className="rs-reasonline"><span>REASON</span><b>{label}</b></div>
        <ol className="rs-steps">
          <li>The appointment is put on hold as <b>Reschedule requested</b>.</li>
          <li>{guardian} gets an email with a link to choose a new date and time.</li>
          <li>You are notified when a new time is picked. Their payment carries over.</li>
        </ol>
        <p className="rs-error" role="alert">{error}</p>
        <div className="rs-actions">
          <button type="button" className="rs-btn ghost" onClick={() => { setStep(1); setError('') }} disabled={busy}>Back</button>
          <button type="button" className="rs-btn primary" onClick={submit} disabled={busy}><Send size={16} aria-hidden="true" />{busy ? 'Sending…' : 'Yes, send request'}</button>
        </div>
      </Frame>
    )
  }
  return (
    <Frame key="reason" labelId="rs-reason" onClose={close}>
      <div className="rs-head">
        <div><h2 id="rs-reason" className="rs-title">Reschedule appointment</h2><p className="rs-sub">Pick a reason. The guardian is emailed and chooses a new date and time.</p></div>
        <button type="button" className="rs-x" onClick={close} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      <div className="rs-summary">
        <Avatar id={appt.patientId || appt.id} name={appt.patientName} size={44} />
        <div><b>{appt.patientName}</b><span>{appt.service} session · {appt.minutes} min</span>
          <em><Calendar size={13} aria-hidden="true" />{day(appt.date)}<Clock size={13} aria-hidden="true" />{range(appt.start, appt.end)}</em></div>
      </div>
      <p className="rs-label" id="rs-why">Reason for rescheduling</p>
      <div className="rs-reasons" role="radiogroup" aria-labelledby="rs-why">
        {REASONS.map(([k, title, sub]) => (
          <label key={k} className={`rs-reason${reason === k ? ' on' : ''}`}>
            <input type="radio" name="rs-reason" value={k} checked={reason === k} onChange={() => setReason(k)} />
            <i aria-hidden="true" /><span><b>{title}</b>{sub && <small>{sub}</small>}</span>
          </label>
        ))}
      </div>
      <div className="rs-msg-head"><label className="rs-label" htmlFor="rs-msg">Message to the guardian {reason === 'other' ? '(required)' : '(optional)'}</label><span>{message.length} / 300</span></div>
      <textarea id="rs-msg" className="rs-msg" rows={3} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Sorry for the change. I will make sure the new time works for ${appt.patientName.split(' ')[0]}.`} />
      <p className="rs-info"><Info size={17} aria-hidden="true" />Payment stays valid. The patient picks a new time from your open schedule, no extra charge.</p>
      <div className="rs-actions">
        <button type="button" className="rs-btn ghost" onClick={close}>Cancel</button>
        <button type="button" className="rs-btn primary" onClick={() => setStep(2)} disabled={!reason || needMessage}>Continue<ChevronRight size={16} aria-hidden="true" /></button>
      </div>
    </Frame>
  )
}

// Resend email, cancel the request, or give up an expired one. kind: 'resend' | 'cancelReschedule' | 'cancelExpired'
const ASK = {
  cancelReschedule: ['Cancel the reschedule request?', 'The session returns to its original time, if that time is still free.', 'Cancel request', 'cancelReschedule', 'Request cancelled. The session is confirmed again.'],
  cancelExpired: ['Cancel this appointment?', 'No new time was picked. The clinic is told to handle the refund according to its policy.', 'Cancel appointment', 'cancelExpired', 'Appointment cancelled. The clinic was told about the refund.'],
}
export function RescheduleAskModal({ appt, kind, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [title, body, yes, call, toast] = ASK[kind]
  const go = async () => {
    setBusy(true); setError('')
    try { await apptApi[call](appt.id); onDone(toast) } catch (e) { setError(e.message || 'Could not do that.'); setBusy(false) }
  }
  return (
    <Frame labelId="rs-ask" className="small" onClose={onClose} locked={busy}>
      <h2 id="rs-ask" className="rs-title center">{title}</h2>
      <p className="rs-sub center">{appt.patientName}. {body}</p>
      <p className="rs-error" role="alert">{error}</p>
      <div className="rs-actions">
        <button type="button" className="rs-btn ghost" onClick={onClose} disabled={busy} data-autofocus>Keep as is</button>
        <button type="button" className="rs-btn primary" onClick={go} disabled={busy}>{busy ? 'Working…' : yes}</button>
      </div>
    </Frame>
  )
}
