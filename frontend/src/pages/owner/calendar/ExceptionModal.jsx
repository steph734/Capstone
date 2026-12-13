import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, Ban, SunMoon, X } from 'lucide-react'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import { AFTERNOON, CLINIC, MORNING, NOTE_MAX, REASONS, STEPS, dayLong, fmt12, fmtHour, newRequestId, plural, previewException, reopenDay, saveException, toMin } from './calendarApi'

const PRESETS = [
  ['morning', 'Morning only', `${fmt12(MORNING.from)} to ${fmt12(MORNING.to)}`, MORNING],
  ['afternoon', 'Afternoon only', `${fmt12(AFTERNOON.from)} to ${fmt12(AFTERNOON.to)}`, AFTERNOON],
  ['custom', 'Custom hours', 'Pick start and end', null],
]
const presetOf = (from, to) => (from === MORNING.from && to === MORNING.to ? 'morning' : from === AFTERNOON.from && to === AFTERNOON.to ? 'afternoon' : 'custom')

// "Set half day" (type half_day) and "Close this day" (type closed). A bottom sheet on phones.
export default function ExceptionModal({ type, date, branches, initial, onClose, onSaved }) {
  const closing = type === 'closed'
  const ref = useDialogA11y({ onEscape: onClose })
  const [preset, setPreset] = useState(() => (initial?.openFrom ? presetOf(initial.openFrom, initial.openTo) : 'morning'))
  const [from, setFrom] = useState(initial?.openFrom || MORNING.from)
  const [to, setTo] = useState(initial?.openTo || MORNING.to)
  const [chosen, setChosen] = useState(() => new Set(branches.map((b) => b.id)))
  const [reason, setReason] = useState(initial?.reasonCode || 'holiday')
  const [note, setNote] = useState(initial?.reasonText || '')
  const [ask, setAsk] = useState(true)
  const [affected, setAffected] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const requestId = useRef(newRequestId()) // the same id on a retry, so saving twice never mails twice

  const hours = useMemo(() => {
    if (closing) return null
    const p = PRESETS.find((x) => x[0] === preset)?.[3]
    return p ? { from: p.from, to: p.to } : { from, to }
  }, [closing, preset, from, to])
  const hoursError = !closing && hours && toMin(hours.to) - toMin(hours.from) < 60 ? 'Keep the clinic open for at least 1 hour, or close the whole day.' : ''
  const body = () => ({ date, type, ...(closing ? {} : { openFrom: hours.from, openTo: hours.to }), branchIds: [...chosen], reasonCode: reason, reasonText: note.trim(), notify: ask })

  // Who falls in the closed hours: asked again when the hours or the branches change.
  const key = JSON.stringify([type, hours, [...chosen].sort()])
  useEffect(() => {
    if (hoursError || !chosen.size) { setAffected([]); return undefined }
    let live = true
    const t = setTimeout(() => { previewException(body()).then((d) => { if (live) setAffected(d.affected || []) }).catch(() => { if (live) setAffected([]) }) }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setChosen((s) => { const n = new Set(s); if (n.has(id)) { if (n.size > 1) n.delete(id) } else n.add(id); return n })
  const save = async () => {
    if (sending.current || hoursError || !chosen.size) return
    sending.current = true; setBusy(true); setError('')
    try { onSaved(await saveException({ ...body(), requestId: requestId.current })) } catch (e) { setError(e.status && e.status < 500 ? e.message : 'We could not save this day. Please try again.'); sending.current = false; setBusy(false) }
  }

  const open = (h) => !closing && hours && toMin(hours.from) <= h * 60 && (h + 1) * 60 <= toMin(hours.to)
  const hourCells = Array.from({ length: (toMin(CLINIC.to) - toMin(CLINIC.from)) / 60 }, (_, i) => toMin(CLINIC.from) / 60 + i)
  const title = closing ? 'Close this day' : 'Set half day'
  const Icon = closing ? Ban : SunMoon

  return createPortal(
    <div className="oc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div ref={ref} className="oc-modal" role="dialog" aria-modal="true" aria-labelledby="oc-title" tabIndex={-1}>
        <span className="oc-handle" aria-hidden="true" />
        <header className="oc-mhead">
          <span className={`oc-mico ${closing ? 'grey' : 'blue'}`} aria-hidden="true"><Icon size={22} /></span>
          <div><h2 id="oc-title">{title}</h2><p>{dayLong(date)}</p></div>
          <button type="button" className="oc-x" onClick={onClose} aria-label="Close" disabled={busy}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="oc-mbody">
          <p className="oc-label">Open hours</p>
          {closing ? (
            <p className="oc-closedline"><Ban size={17} aria-hidden="true" /> Closed all day. No new bookings can be made.</p>
          ) : (
            <div className="oc-presets" role="radiogroup" aria-label="Open hours">
              {PRESETS.map(([id, name, sub, range]) => (
                <button key={id} type="button" role="radio" aria-checked={preset === id} className={preset === id ? 'on' : ''} onClick={() => { setPreset(id); if (range) { setFrom(range.from); setTo(range.to) } }}>
                  <i aria-hidden="true" /><span><b>{name}</b><small>{id === 'custom' && preset === 'custom' ? `${fmt12(from)} to ${fmt12(to)}` : sub}</small></span>
                </button>
              ))}
            </div>
          )}
          {!closing && preset === 'custom' && (
            <div className="oc-custom">
              <label>Opens<select value={from} onChange={(e) => setFrom(e.target.value)}>{STEPS.slice(0, -1).map((t) => <option key={t} value={t}>{fmt12(t)}</option>)}</select></label>
              <label>Closes<select value={to} onChange={(e) => setTo(e.target.value)}>{STEPS.slice(1).map((t) => <option key={t} value={t}>{fmt12(t)}</option>)}</select></label>
            </div>
          )}
          {hoursError && <p className="oc-error" role="alert">{hoursError}</p>}
          <div className="oc-bar" aria-hidden="true">{hourCells.map((h) => <i key={h} className={open(h) ? 'on' : ''} />)}</div>
          <div className="oc-bar-labels" aria-hidden="true"><span>{fmtHour(toMin(CLINIC.from) / 60)}</span><span>12 PM</span><span>{fmtHour(toMin(CLINIC.to) / 60)}</span></div>

          <p className="oc-label">Applies to</p>
          <div className="oc-chips">
            {branches.map((b) => (
              <button key={b.id} type="button" aria-pressed={chosen.has(b.id)} className={chosen.has(b.id) ? 'on' : ''} onClick={() => toggle(b.id)}>{chosen.has(b.id) && <Check size={15} aria-hidden="true" />}{b.name}</button>
            ))}
          </div>
          <p className="oc-hint">Tap a branch to remove it. Default is every branch you own.</p>

          <p className="oc-label">Reason (shown to patients)</p>
          <div className="oc-chips reason" role="radiogroup" aria-label="Reason">
            {REASONS.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={reason === id} className={reason === id ? 'on' : ''} onClick={() => setReason(id)}>{name}</button>)}
          </div>
          <label className="oc-note-field"><span className="oc-sr">Short note for patients (optional)</span>
            <input value={note} maxLength={NOTE_MAX} placeholder="Short note for patients (optional)" onChange={(e) => setNote(e.target.value)} />
            <small>{note.length} / {NOTE_MAX}</small>
          </label>

          {affected.length > 0 && (
            <section className="oc-affected" aria-label="Affected appointments">
              <h3><AlertTriangle size={18} aria-hidden="true" /> {closing ? `${plural(affected.length, 'appointment is', 'appointments are')} on this day` : `${plural(affected.length, 'appointment falls', 'appointments fall')} in the closed hours`}</h3>
              <ul>{affected.map((a) => <li key={a.id}><b>{fmt12(a.time)}</b><span>{a.patient}</span><em>{a.therapist}</em></li>)}</ul>
              <label className="oc-switch">
                <input type="checkbox" role="switch" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
                <i aria-hidden="true" /><span><b>Ask these patients to choose a new time</b> <small>(email and in-app)</small></span>
              </label>
              <p className="oc-hint">Status changes to Reschedule Requested. Payment carries over, no extra charge.</p>
            </section>
          )}
          {error && <p className="oc-error big" role="alert">{error}</p>}
        </div>
        <footer className="oc-mfoot">
          <button type="button" className="oc-btn line" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="oc-btn dark" onClick={save} disabled={busy || Boolean(hoursError)} aria-busy={busy}>{busy ? <><span className="oc-spin" aria-hidden="true" /> Saving…</> : title === 'Set half day' ? 'Save half day' : 'Close this day'}</button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}

// "Reopen full day": says what happens to people who were asked to move.
export function ReopenModal({ date, branchIds, onClose, onDone }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const go = async () => {
    if (sending.current) return
    sending.current = true; setBusy(true); setError('')
    try { onDone(await reopenDay({ date, branchIds })) } catch (e) { setError(e.status && e.status < 500 ? e.message : 'We could not reopen this day. Please try again.'); sending.current = false; setBusy(false) }
  }
  return createPortal(
    <div className="oc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div ref={ref} className="oc-modal small" role="dialog" aria-modal="true" aria-labelledby="oc-reopen" tabIndex={-1}>
        <span className="oc-handle" aria-hidden="true" />
        <header className="oc-mhead"><div><h2 id="oc-reopen">Reopen {dayLong(date)}?</h2></div><button type="button" className="oc-x" onClick={onClose} aria-label="Close" disabled={busy}><X size={18} aria-hidden="true" /></button></header>
        <div className="oc-mbody">
          <p className="oc-text">Patients can book this day again. Anyone who was asked to choose a new time and has not answered yet goes back to their original appointment, and their link stops working. Anyone who already picked a new time stays on it.</p>
          {error && <p className="oc-error big" role="alert">{error}</p>}
        </div>
        <footer className="oc-mfoot">
          <button type="button" className="oc-btn line" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="oc-btn dark" onClick={go} disabled={busy} aria-busy={busy}>{busy ? 'Reopening…' : 'Reopen full day'}</button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
