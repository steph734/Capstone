import { Ban, Clock, Pencil, RefreshCw, SunMoon } from 'lucide-react'
import { dayTitle, plural } from './calendarApi'

const CHIP = { open: ['green', 'Open all day'], half: ['blue', 'Half day'], closed: ['grey', 'Closed'], mixed: ['amber', 'Branches differ'] }
const TONE = { Confirmed: 'green', Pending: 'amber', 'Reschedule Requested': 'orange', Completed: 'blue', Cancelled: 'grey', 'No Show': 'grey' }

// "SELECTED DAY": the date, its status, that day's appointments and (for the owner) the two availability buttons.
export default function DayPanel({ date, day, loading, error, onRetry, onHalf, onClose, onReopen, onOpenAppointment }) {
  if (error) return <aside className="oc-panel oc-card" aria-label="Selected day"><p className="oc-error" role="alert">{error} <button type="button" className="oc-link" onClick={onRetry}>Retry</button></p></aside>
  if (loading || !day) return <aside className="oc-panel oc-card" aria-busy="true" aria-label="Selected day"><div className="oc-skel"><i /><i /><i /></div></aside>
  const [tone, chip] = CHIP[day.status] || CHIP.open
  const live = day.appointments.filter((a) => a.status !== 'Reschedule Requested').length
  const line = day.status === 'closed'
    ? `${plural(day.appointments.length, 'appointment', 'appointments')} · Closed`
    : `${plural(day.appointments.length, 'appointment', 'appointments')} · ${plural(day.slotsOpen, 'slot', 'slots')} open${day.hours ? ` · ${day.hours}` : ''}`
  void live
  const set = day.exception // the same setting on every selected branch
  return (
    <aside className="oc-panel oc-card" aria-label="Selected day">
      <p className="oc-kicker">Selected day</p>
      <div className="oc-panel-head"><h2>{dayTitle(date)}</h2><span className={`oc-chip ${tone}`}>{chip}</span></div>
      <p className="oc-sub">{line}</p>

      {set && (
        <div className="oc-hours" role="note"><Clock size={18} aria-hidden="true" /><p><b>{set.hours}</b>{set.reasonCode ? ` Reason: ${set.reasonCode.replace('_', ' ').replace(/^./, (c) => c.toUpperCase())}.` : ''}{set.reasonText ? ` ${set.reasonText}` : ''}</p></div>
      )}
      {day.status === 'mixed' && (
        <ul className="oc-branches" aria-label="Hours by branch">{day.perBranch.map((b) => <li key={b.branchId}><b>{b.name}</b><span>{b.type === 'open' ? 'Open all day' : b.hours}</span></li>)}</ul>
      )}
      {day.weeklyOff && <p className="oc-note">The clinic is closed every Sunday.</p>}

      {day.appointments.length > 0 ? (
        <ul className="oc-appts">
          {day.appointments.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onOpenAppointment?.(a.id)} aria-label={`${a.time} ${a.patient}, ${a.statusLabel}`}>
                <span className="t">{a.time}</span>
                <span className="who"><strong>{a.patient}</strong><em>{[a.therapist, a.service].filter(Boolean).join(' · ')}</em><span className={`oc-chip sm ${TONE[a.status] || 'grey'}`}>{a.statusLabel}</span></span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="oc-none">No appointments on this day.</p>}

      {day.editable && (
        <div className="oc-avail">
          <p className="oc-kicker">Availability for this day</p>
          {day.status === 'half' || day.status === 'closed' ? (
            <div className="oc-btns">
              <button type="button" className="oc-btn line" onClick={onHalf}><Pencil size={16} aria-hidden="true" /> Edit hours</button>
              <button type="button" className="oc-btn line" onClick={onReopen}><RefreshCw size={16} aria-hidden="true" /> Reopen full day</button>
            </div>
          ) : (
            <>
              <div className="oc-btns">
                <button type="button" className="oc-btn half" onClick={onHalf}><SunMoon size={16} aria-hidden="true" /> Half day only</button>
                <button type="button" className="oc-btn line" onClick={onClose}><Ban size={16} aria-hidden="true" /> Close this day</button>
              </div>
              <p className="oc-hint">Patients cannot book closed hours. Anyone already booked is asked to choose a new time.</p>
            </>
          )}
        </div>
      )}
      {day.past && <p className="oc-note">This day has passed, so it can only be viewed.</p>}
    </aside>
  )
}
