import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Calendar, Check, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'
import useDialogA11y from '../payments/useDialogA11y'
import { authFetch, getSessionToken } from '../../utils/session'
import '../../pages/therapist/appointments/rescheduleModals.css'
import './patientReschedule.css'

// "Your appointment needs a new time": opens for a signed-in patient who has an open request (also from the email link).
// "Remind me later" hides it until the next visit. The server re-checks the slot when confirming.
// Keyed by the sign-in, so signing in again brings the reminder back.
const laterKey = () => `reschedule-later:${String(getSessionToken() || '').slice(-8)}`
const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
const day = (iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
const range = (a, b) => { const x = clock(a), y = clock(b); return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)} to ${y}` : `${x} to ${y}` }
const shift = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
const readLater = () => { try { return JSON.parse(sessionStorage.getItem(laterKey()) || '[]') } catch { return [] } }

function Chooser({ item, onLater, onDone, onClinic }) {
  const thisMonth = manilaToday().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [days, setDays] = useState(null)
  const [date, setDate] = useState('')
  const [start, setStart] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const moved = useRef(false)
  const ref = useDialogA11y({ onEscape: onLater, locked: busy })

  const load = useCallback(async (m) => {
    try {
      const d = (await authFetch(`/api/reschedule/requests/${item.id}/slots`, { query: { month: m } })).days
      setDays(d)
      const firstOpen = Object.keys(d).find((k) => d[k].some((s) => !s.taken))
      // Nothing left this month: look at the next one once, so the guardian does not face an empty calendar.
      if (!firstOpen && !moved.current && m === thisMonth) { moved.current = true; setMonth(shift(m, 1)); return }
      setDate((cur) => (cur && d[cur]?.some((s) => !s.taken) ? cur : firstOpen || ''))
    } catch (e) { setDays({}); setError(e.message || 'Could not load the open times.') }
  }, [item.id, thisMonth])
  useEffect(() => { setDays(null); setStart(''); load(month) }, [month, load])

  const confirm = async () => {
    setBusy(true); setError('')
    try { onDone(await authFetch(`/api/reschedule/requests/${item.id}/confirm`, { method: 'POST', body: { date, start } })) } catch (e) {
      setError(e.message || 'Could not confirm that time.'); setBusy(false)
      if (e.code === 'SLOT_TAKEN') { setStart(''); load(month) }
    }
  }
  const times = (date && days?.[date]) || []
  const slot = times.find((s) => s.start === start)
  const [y, m] = month.split('-').map(Number)
  const blanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()

  return (
    <div className="rs-overlay">
      <div ref={ref} className="rs-card wide" role="dialog" aria-modal="true" aria-labelledby="pr-title" tabIndex={-1}>
        <div className="rs-head">
          <div><h2 id="pr-title" className="rs-title">Your appointment needs a new time</h2><p className="rs-sub">Pick a new date and time that works for {item.patientName.split(' ')[0]}.</p></div>
          <button type="button" className="rs-x" onClick={onLater} aria-label="Close and remind me later"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="pr-why">
          <span aria-hidden="true"><RefreshCw size={20} /></span>
          <div><b>{item.therapistName} needs to reschedule</b><small>Was {day(item.original.date)} at {clock(item.original.start)} · {item.service} session · Reason: {item.reason}</small></div>
        </div>
        {item.linkValid === false && <p className="rs-error">That email link is no longer valid, but you can still choose a new time here.</p>}
        {item.message && <p className="pr-msg">"{item.message}"</p>}

        <div className="pr-grid">
          <div>
            <div className="pr-month"><h3 aria-live="polite">{new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })}</h3>
              <span><button type="button" onClick={() => { setDate(''); setMonth(shift(month, -1)) }} disabled={month <= thisMonth} aria-label="Previous month"><ChevronLeft size={16} aria-hidden="true" /></button>
                <button type="button" onClick={() => { setDate(''); setMonth(shift(month, 1)) }} disabled={month >= shift(thisMonth, 3)} aria-label="Next month"><ChevronRight size={16} aria-hidden="true" /></button></span></div>
            <div className="pr-cal" aria-busy={days === null}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="pr-dow" aria-hidden="true">{d}</span>)}
              {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: count }, (_, i) => {
                const key = `${month}-${String(i + 1).padStart(2, '0')}`
                const open = Boolean(days?.[key]?.some((s) => !s.taken))
                return <button key={key} type="button" className={`pr-day${open ? ' open' : ''}${date === key ? ' on' : ''}`} disabled={!open} aria-pressed={date === key} aria-label={`${day(key)}${open ? ', has open times' : ', not available'}`} onClick={() => { setDate(key); setStart(''); setError('') }}>{i + 1}</button>
              })}
            </div>
          </div>
          <div>
            <p className="rs-label pr-times-label">{date ? `Available times · ${day(date)}` : days === null ? 'Loading open times…' : 'No open times this month'}</p>
            <div className="pr-times">
              {times.map((s) => <button key={s.start} type="button" disabled={s.taken} aria-pressed={start === s.start} className={start === s.start ? 'on' : ''} aria-label={`${clock(s.start)}${s.taken ? ', already taken' : ''}`} onClick={() => { setStart(s.start); setError('') }}>{clock(s.start)}</button>)}
            </div>
            {times.some((s) => s.taken) && <p className="pr-hint">Struck-out times are already taken.</p>}
          </div>
        </div>

        {slot && <div className="pr-selected"><b><Calendar size={15} aria-hidden="true" />{day(date)} · {range(slot.start, slot.end)}</b><span>Same therapist</span></div>}
        <p className="pr-foot">Choose by {new Date(item.expiresAt).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })}. Your payment carries over, no extra charge. Cannot make any time? <button type="button" onClick={onClinic}>Message the clinic</button></p>
        <p className="rs-error" role="alert">{error}</p>
        <div className="rs-actions">
          <button type="button" className="rs-btn ghost" onClick={onLater} disabled={busy}>Remind me later</button>
          <button type="button" className="rs-btn primary" onClick={confirm} disabled={!slot || busy}>{busy ? 'Confirming…' : 'Confirm new time'}</button>
        </div>
      </div>
    </div>
  )
}

function Done({ result, onClose, onView }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const { next, original } = result
  return (
    <div className="rs-overlay">
      <div ref={ref} className="rs-card small center" role="dialog" aria-modal="true" aria-labelledby="pr-done" tabIndex={-1}>
        <span className="rs-icon ok" aria-hidden="true"><Check size={34} /></span>
        <h2 id="pr-done" className="rs-title">New time confirmed</h2>
        <p className="rs-sub">{result.patientName.split(' ')[0]} is booked with {result.therapistName}. We emailed you the details and told your therapist.</p>
        <div className="pr-new"><span>NEW APPOINTMENT</span><b>{day(next.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · {range(next.start, next.end)}</b><small>{result.service} session · {result.place}</small><s>{day(original.date)} · {clock(original.start)}</s></div>
        <div className="rs-actions"><button type="button" className="rs-btn ghost" onClick={onView}>View appointments</button><button type="button" className="rs-btn" onClick={onClose} data-autofocus>Done</button></div>
      </div>
    </div>
  )
}

export default function PatientReschedule() {
  const [items, setItems] = useState([])
  const [done, setDone] = useState(null)
  const location = useLocation()
  const navigate = useNavigate()
  const linked = new URLSearchParams(location.search).get('reschedule')

  // Once per visit, and again when an email link is opened.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const query = {}
    if (params.get('reschedule') && params.get('t')) { query.reschedule = params.get('reschedule'); query.t = params.get('t') }
    if (linked) { // opening the link means "show me now", and the token never stays in the address bar
      sessionStorage.setItem(laterKey(), JSON.stringify(readLater().filter((x) => x !== linked)))
      params.delete('reschedule'); params.delete('t')
      navigate({ pathname: location.pathname, search: params.toString() }, { replace: true })
    }
    authFetch('/api/reschedule/requests', { query }).then((d) => setItems((d.items || []).filter((i) => !readLater().includes(i.id)))).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // "Choose a new time" on Home: show it again even after "Remind me later".
  useEffect(() => {
    const open = () => authFetch('/api/reschedule/requests').then((d) => setItems(d.items || [])).catch(() => {})
    window.addEventListener('reschedule:open', open)
    return () => window.removeEventListener('reschedule:open', open)
  }, [])

  const item = items[0]
  const drop = () => setItems((l) => l.slice(1))
  const later = () => { sessionStorage.setItem(laterKey(), JSON.stringify([...new Set([...readLater(), item.id])])); drop() }

  useEffect(() => {
    if (!item && !done) return undefined
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [item, done])

  if (done) return <Done result={done} onClose={() => { setDone(null); window.dispatchEvent(new Event('focus')) }} onView={() => { setDone(null); navigate('/appointments') }} />
  if (!item) return null
  return <Chooser key={item.id} item={item} onLater={later} onClinic={() => { later(); navigate('/messages') }} onDone={(r) => { drop(); setDone(r) }} />
}
