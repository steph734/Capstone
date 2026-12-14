import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Calendar, Clock, MapPin } from 'lucide-react'
import SessionCalendar from '../therapist/appointments/SessionCalendar'
import { monthKey, shiftMonth, longDate } from '../therapist/appointments/format'
import CheckoutModal from '../../components/CheckoutModal'
import { authFetch } from '../../utils/session'
import { save, clearSaved } from '../../utils/bookingPayments'
import '../therapist/appointments/appointments.css'
import './RecommendationBook.css'

const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

// Patient side of "recommend another session": pick a day and time on the shared calendar, hold it, then pay with the existing GCash / Maya checkout.
// props: target = { id } or { token } (from the e-mail link); onClose(); onBooked()
export default function RecommendationBook({ target, onClose, onBooked }) {
  const today = manilaToday()
  const [rec, setRec] = useState(null)
  const [error, setError] = useState('')
  const [month, setMonth] = useState(today.slice(0, 7))
  const [days, setDays] = useState(null)
  const [calError, setCalError] = useState('')
  const [date, setDate] = useState(null)
  const [slots, setSlots] = useState(null)
  const [closure, setClosure] = useState(null)
  const [start, setStart] = useState(null)
  const [busy, setBusy] = useState(false)
  const [hold, setHold] = useState(null) // response of /start
  const closeRef = useRef(null)

  useEffect(() => {
    let off = false
    authFetch(`/api/recommendations/${target.id || target.token}`)
      .then((r) => { if (!off) setRec(r.recommendation) })
      .catch((e) => { if (!off) setError(e.message || 'Could not load this recommendation.') })
    return () => { off = true }
  }, [target.id, target.token])

  const id = rec?.id
  const loadMonth = useCallback((m) => {
    if (!id) return
    setCalError('')
    authFetch(`/api/recommendations/${id}/calendar`, { query: { month: m } }).then((r) => setDays(r.days)).catch((e) => setCalError(e.message))
  }, [id])
  useEffect(() => { setDays(null); loadMonth(month) }, [month, loadMonth])

  useEffect(() => {
    if (!id || !date) return
    setSlots(null); setStart(null); setClosure(null); setError('')
    authFetch(`/api/recommendations/${id}/slots`, { query: { date } })
      .then((r) => { setSlots(r.slots || []); setClosure(r.closure || null) })
      .catch((e) => { setSlots([]); setError(e.message) })
  }, [id, date])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !hold) onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [hold, onClose])

  const slot = slots?.find((s) => s.start === start)
  const pick = (d) => { if (d >= today) setDate(d) }

  // Hold the time, then open the payment window in "resume" mode on this booking (same flow as the booking page).
  const proceed = async () => {
    if (!date || !slot || busy) return
    setBusy(true); setError('')
    try {
      const r = await authFetch(`/api/recommendations/${id}/start`, { method: 'POST', body: { date, start } })
      const sessionLabel = `${longDate(date)} · ${r.label}`
      save({ bookingId: r.bookingId, token: r.accessToken, total: r.amount * 100, sessionLabel, therapistLabel: r.therapistName, patientName: r.patientName, merchantName: r.branchName || 'TherapyPro' })
      setHold(r)
    } catch (e) {
      setError(e.message || 'Could not hold that time.')
      authFetch(`/api/recommendations/${id}/slots`, { query: { date } }).then((x) => setSlots(x.slots || [])).catch(() => {})
      setStart(null)
    } finally { setBusy(false) }
  }

  const expired = rec && (rec.expired || rec.status === 'Expired')
  const unavailable = rec && rec.status !== 'Sent'
  const selectedClosed = date && days?.[date]?.state === 'closed'

  return (
    <div className="rb-backdrop" onMouseDown={() => { if (!hold) onClose() }}>
      <div className="rb-dialog" role="dialog" aria-modal="true" aria-labelledby="rb-title" onMouseDown={(e) => e.stopPropagation()}>
        <header className="rb-head">
          <div>
            <h2 id="rb-title">Book your next session</h2>
            {rec && <p>{rec.sessionType} · with {rec.therapistName}{rec.branchName ? ` · ${rec.branchName}` : ''}</p>}
          </div>
          <button ref={closeRef} type="button" className="rb-x" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </header>
        {!rec && !error && <p className="rb-muted">Loading...</p>}
        {!rec && error && <p className="rb-error" role="alert">{error}</p>}
        {rec && (expired || unavailable) && <p className="rb-error" role="alert">{expired ? 'This recommendation has expired. You can still book a session from the Appointments page.' : 'This recommendation is no longer open.'}</p>}
        {rec && !expired && !unavailable && (
          <div className="rb-body">
            <SessionCalendar
              month={month} days={days} loading={!days} error={calError} selected={date} today={today} showCount={false}
              onSelect={pick} onMonth={(n) => setMonth((m) => shiftMonth(m, n))} onToday={() => { setMonth(monthKey(today)); setDate(today) }} onRetry={() => loadMonth(month)}
            />
            <section className="rb-times" aria-label="Available times">
              <h3><Calendar size={16} aria-hidden="true" /> {date ? longDate(date) : 'Choose a day'}</h3>
              {closure?.type === 'half' && <p className="rb-note half">Half day: {closure.hours || 'morning only'}.</p>}
              {selectedClosed && <p className="rb-note closed">The clinic is closed on this date.</p>}
              {date && slots === null && <p className="rb-muted">Loading times...</p>}
              {date && slots && !slots.length && !selectedClosed && <p className="rb-muted">No free times on this day. Try another date.</p>}
              {slots?.length > 0 && (
                <div className="rb-slots" role="radiogroup" aria-label="Times">
                  {slots.map((s) => (
                    <button key={s.start} type="button" role="radio" aria-checked={s.start === start} className={s.start === start ? 'on' : ''} onClick={() => setStart(s.start)}><Clock size={13} aria-hidden="true" /> {s.label}</button>
                  ))}
                </div>
              )}
              <p className="rb-hint"><MapPin size={14} aria-hidden="true" /> The time is held for 15 minutes while you pay.</p>
              {error && <p className="rb-error" role="alert">{error}</p>}
            </section>
          </div>
        )}
        {rec && !expired && !unavailable && (
          <footer className="rb-foot">
            <button type="button" className="pf-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="pf-btn primary" disabled={!slot || busy} onClick={proceed}>{busy ? 'Holding time...' : 'Continue to payment'}</button>
          </footer>
        )}
      </div>
      {hold && (
        <CheckoutModal
          open resume amountCentavos={hold.amount * 100} sessionLabel={`${longDate(date)} · ${hold.label}`} therapistLabel={hold.therapistName} patientName={hold.patientName}
          merchantName={hold.branchName || 'TherapyPro'} summary={{ forLabel: hold.branchName || 'TherapyPro', dateLabel: longDate(date), timeLabel: hold.label, modeLabel: rec?.sessionMode === 'Online' ? 'Online session' : 'In-person session' }}
          onClose={() => { clearSaved(); setHold(null); if (date) setDate((d) => d) }}
          onRedirect={() => { clearSaved(); setHold(null); onBooked?.() }}
          onSuccess={() => { clearSaved(); setHold(null); onBooked?.() }}
          onPickAnotherTime={() => { clearSaved(); setHold(null); setStart(null) }}
        />
      )}
    </div>
  )
}
