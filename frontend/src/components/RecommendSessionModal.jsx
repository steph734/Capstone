import { useEffect, useRef, useState } from 'react'
import { apiGet, apiPost } from '../utils/api'
import './RecommendSessionModal.css'

// Dropdown label -> the value the API / session_recommendations collection stores.
const SESSION_TYPES = [
  { value: 'Cognitive', label: 'Cognitive Therapy' },
  { value: 'Speech', label: 'Speech Therapy' },
  { value: 'Occupational', label: 'Occupational Therapy' },
]
const MODES = ['In-Person', 'Online']
const DURATIONS = [30, 45, 60, 90]
const WITHIN = [{ id: '1w', label: '1 week' }, { id: '2w', label: '2 weeks' }, { id: '1m', label: '1 month' }, { id: 'none', label: 'No deadline' }]
const CHANNELS = [
  { id: 'email', label: 'Email' },
  { id: 'in_app', label: 'In-app notification' },
  { id: 'chat', label: 'Chat' },
]
const LIMIT = 1000

const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const sentLabel = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' })

// Maps whatever the appointment's session type was onto one of the three offered.
export function defaultRecommendedType(type) {
  const t = String(type || '').toLowerCase()
  if (t.startsWith('speech')) return 'Speech'
  if (t.startsWith('occupational')) return 'Occupational'
  return 'Cognitive'
}

/**
 * "Recommend another session": the therapist suggests a follow-up; the parent picks the date, time and payment.
 * props: patient { name, guardian, lastSessionLabel }, therapistName, appointmentId (the completed session), defaultType, onClose(), onSent(result)
 * One open recommendation per appointment: when one exists the modal opens in "Update" mode with its values.
 */
export default function RecommendSessionModal({ patient, therapistName, appointmentId, defaultType, onClose, onSent }) {
  const first = String(patient?.name || 'the patient').split(/\s+/)[0]
  const [sessionType, setSessionType] = useState(defaultRecommendedType(defaultType))
  const [sessionMode, setSessionMode] = useState('In-Person')
  const [duration, setDuration] = useState(60)
  const [within, setWithin] = useState('2w')
  const [message, setMessage] = useState(
    `${first} is doing well in therapy. It would be good to have another therapy session to keep the progress going. Please pick a date and time that works for you.`
  )
  const [via, setVia] = useState({ email: true, in_app: true, chat: false })
  const [existing, setExisting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false) // double-submit guard
  const closeRef = useRef(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  // An open recommendation for this appointment: show its values and update it instead of making a second one.
  useEffect(() => {
    let live = true
    apiGet(`/api/recommendations?appointmentId=${appointmentId}`).then((d) => {
      const open = (d.recommendations || []).find((r) => r.status === 'Sent')
      if (!live || !open) return
      setExisting(open)
      setSessionType(open.sessionType); setSessionMode(open.sessionMode); setDuration(open.durationMinutes)
      setWithin(open.bookWithin || 'none'); setMessage(open.message || '')
      setVia({ email: open.sentVia.includes('email'), in_app: open.sentVia.includes('in_app'), chat: open.sentVia.includes('chat') })
    }).catch(() => {})
    return () => { live = false }
  }, [appointmentId])

  const sendVia = CHANNELS.filter((c) => via[c.id]).map((c) => c.id)
  const canSend = !busy && message.trim() && message.length <= LIMIT && sendVia.length > 0
  const service = SESSION_TYPES.find((t) => t.value === sessionType)?.label || sessionType
  const withinText = { '1w': 'Book within 1 week', '2w': 'Book within 2 weeks', '1m': 'Book within 1 month' }[within] || 'No deadline'
  const doctor = therapistName || 'Your therapist'

  const submit = async () => {
    if (!canSend || sending.current) return
    sending.current = true
    setBusy(true); setError('')
    try {
      const data = await apiPost('/api/recommendations', {
        appointmentId, sessionType, sessionMode, durationMinutes: duration, message: message.trim(), sendVia, bookWithin: within === 'none' ? null : within,
      })
      onSent?.(data)
    } catch (err) {
      setError(err.message || 'Could not send the recommendation.')
      setBusy(false); sending.current = false
    }
  }

  return (
    <div className="rsm-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="rsm-modal wide" role="dialog" aria-modal="true" aria-labelledby="rsm-title">
        <div className="rsm-head">
          <span className="rsm-star" aria-hidden="true">☆</span>
          <div className="rsm-titles">
            <h2 id="rsm-title">Recommend another session{existing && <span className="rsm-sent">Sent {sentLabel(existing.createdAt)}</span>}</h2>
            <p>Let the parent know how the patient is doing. They will pick the date, time and payment themselves.</p>
          </div>
          <button ref={closeRef} className="rsm-close" onClick={onClose} disabled={busy} aria-label="Close">×</button>
        </div>

        <div className="rsm-cols">
          <div className="rsm-body">
            <div className="rsm-patient">
              <span className="rsm-avatar">{initials(patient?.name)}</span>
              <div className="rsm-patient-text">
                <div className="rsm-patient-name">{patient?.name} {patient?.guardian && <span className="rsm-parent">· Parent: {patient.guardian}</span>}</div>
                {patient?.lastSessionLabel && <div className="rsm-last">Last session: {patient.lastSessionLabel}</div>}
              </div>
              <span className="rsm-chip">Just completed</span>
            </div>

            <div className="rsm-row">
              <label className="rsm-field"><span>Recommended session</span>
                <select value={sessionType} onChange={(e) => setSessionType(e.target.value)} disabled={busy}>{SESSION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
              </label>
              <label className="rsm-field"><span>Mode</span>
                <select value={sessionMode} onChange={(e) => setSessionMode(e.target.value)} disabled={busy}>{MODES.map((m) => <option key={m}>{m}</option>)}</select>
              </label>
              <label className="rsm-field"><span>Duration</span>
                <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} disabled={busy}>{DURATIONS.map((d) => <option key={d} value={d}>{d} min</option>)}</select>
              </label>
            </div>

            <fieldset className="rsm-send">
              <legend>Book within</legend>
              <div className="rsm-pills" role="radiogroup" aria-label="Book within">
                {WITHIN.map((w) => <button key={w.id} type="button" role="radio" aria-checked={within === w.id} className={`rsm-pill${within === w.id ? ' on' : ''}`} onClick={() => setWithin(w.id)} disabled={busy}>{w.label}</button>)}
              </div>
            </fieldset>

            <label className="rsm-field"><span>Message to parent</span>
              <textarea rows={4} maxLength={LIMIT} value={message} onChange={(e) => setMessage(e.target.value)} disabled={busy} />
              <small className="rsm-count">{message.length} / {LIMIT}</small>
            </label>

            <fieldset className="rsm-send">
              <legend>Send through</legend>
              <div className="rsm-checks">
                {CHANNELS.map((c) => (
                  <label key={c.id} className="rsm-check">
                    <input type="checkbox" checked={via[c.id]} onChange={(e) => setVia((v) => ({ ...v, [c.id]: e.target.checked }))} disabled={busy} />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
              <p className="rsm-hint">Email goes to the parent's email on file. The recommendation also appears on their dashboard under Upcoming appointment.</p>
              {!sendVia.length && <p className="rsm-error" role="alert">Choose at least one way to send it.</p>}
            </fieldset>
            {error && <p className="rsm-error" role="alert">{error}</p>}
          </div>

          <aside className="rsm-preview" aria-label="What the parent will see">
            <h3>What the parent will see</h3>
            <div className="rsm-mail">
              <div className="rsm-mail-head"><small>Subject</small><strong>{doctor} recommends another session for {first}</strong></div>
              <div className="rsm-mail-body">
                <p>Hello,</p>
                <p className="rsm-mail-msg">{message || ' '}</p>
                <div className="rsm-mail-card">
                  <b>Recommended session</b>
                  <span>{service} · {sessionMode} · {duration} min</span>
                  <span>{withinText}</span>
                </div>
                <div className="rsm-mail-btn">Book recommended session</div>
              </div>
            </div>
          </aside>
        </div>

        <div className="rsm-foot">
          <button className="rsm-btn rsm-btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="rsm-btn rsm-btn-primary" onClick={submit} disabled={!canSend}>
            {busy ? 'Sending…' : existing ? 'Update recommendation' : 'Send recommendation'}
          </button>
        </div>
      </div>
    </div>
  )
}
