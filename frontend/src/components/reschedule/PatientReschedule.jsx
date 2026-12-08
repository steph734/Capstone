import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Info, RefreshCw, UserRound, X } from 'lucide-react'
import useDialogA11y from '../payments/useDialogA11y'
import { authFetch, getSessionToken } from '../../utils/session'
import '../../pages/therapist/appointments/rescheduleModals.css'
import './patientReschedule.css'

// "Your appointment needs a new time": opens for a signed-in patient who has an open request (also from the email link).
// The guardian keeps the SAME therapist or picks a DIFFERENT one, then a date and time.
// "Remind me later" hides it until the next visit. The server re-checks the therapist and the slot when confirming.
// Keyed by the sign-in, so signing in again brings the reminder back.
const laterKey = () => `reschedule-later:${String(getSessionToken() || '').slice(-8)}`
const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
const day = (iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
const range = (a, b) => { const x = clock(a), y = clock(b); return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)} to ${y}` : `${x} to ${y}` }
const shift = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
const readLater = () => { try { return JSON.parse(sessionStorage.getItem(laterKey()) || '[]') } catch { return [] } }
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

function Face({ name, photo, tone = 'violet' }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={`pr-face ${tone}`} aria-hidden="true">
      {photo && !broken ? <img src={photo} alt="" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  )
}

// A select with faces and "Next open": a button with a listbox. Arrows move, Enter picks, Escape closes (handled by the
// modal, which sees the key first), and focus returns to the button.
function TherapistSelect({ list, value, open, setOpen, onPick, error }) {
  const [active, setActive] = useState(0)
  const wrap = useRef(null)
  const button = useRef(null)
  const box = useRef(null)
  const wasOpen = useRef(false)
  const items = list || []

  useEffect(() => {
    if (open) {
      wasOpen.current = true
      setActive(Math.max(0, items.findIndex((t) => t.id === value?.id)))
      box.current?.focus()
      box.current?.scrollIntoView?.({ block: 'nearest' })
    } else if (wasOpen.current) { wasOpen.current = false; button.current?.focus() }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined
    const out = (e) => { if (!wrap.current?.contains(e.target)) { wasOpen.current = false; setOpen(false) } }
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [open, setOpen])

  const pick = (t) => { onPick(t); setOpen(false) }
  const onListKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (items[active]) pick(items[active]) }
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div className="pr-select" ref={wrap}>
      <span className="rs-label" id="pr-th-label">Therapist</span>
      <button
        ref={button} type="button" className={`pr-select-btn${open ? ' open' : ''}`} aria-haspopup="listbox" aria-expanded={open} aria-labelledby="pr-th-label pr-th-value"
        onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) } }}
      >
        {value ? <Face name={value.name} photo={value.photo} /> : <span className="pr-face empty" aria-hidden="true"><UserRound size={18} /></span>}
        <span id="pr-th-value" className="pr-select-text">
          {value ? <><b>{value.name}</b><em> · {value.role}</em></> : <span className="pr-placeholder">Choose a therapist</span>}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && (
        <ul ref={box} className="pr-menu" role="listbox" tabIndex={-1} aria-labelledby="pr-th-label" aria-activedescendant={items[active] ? `pr-opt-${items[active].id}` : undefined} onKeyDown={onListKey}>
          {list === null && <li className="pr-menu-note">Loading therapists…</li>}
          {list !== null && !items.length && <li className="pr-menu-note">{error || 'No other therapist has open times for this service. Keep the same therapist or message the clinic.'}</li>}
          {items.map((t, i) => (
            <li
              key={t.id} id={`pr-opt-${t.id}`} role="option" aria-selected={value?.id === t.id}
              className={`pr-option${i === active ? ' active' : ''}${value?.id === t.id ? ' chosen' : ''}`}
              onMouseEnter={() => setActive(i)} onClick={() => pick(t)}
            >
              <Face name={t.name} photo={t.photo} />
              <span className="pr-option-who"><b>{t.name}</b><small>{t.role}</small></span>
              {value?.id === t.id && <Check size={17} aria-hidden="true" className="pr-option-check" />}
              <span className="pr-option-next">Next open:<br />{day(t.nextOpen)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Chooser({ item, onLater, onDone, onClinic }) {
  const thisMonth = manilaToday().slice(0, 7)
  const [who, setWho] = useState('same') // 'same' | 'other'
  const [therapists, setTherapists] = useState(null) // null = not loaded yet
  const [listError, setListError] = useState('')
  const [picked, setPicked] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [month, setMonth] = useState(thisMonth)
  const [days, setDays] = useState(null)
  const [date, setDate] = useState('')
  const [start, setStart] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const moved = useRef(false)
  const seq = useRef(0)
  // Escape closes the dropdown first, then the modal ("remind me later").
  const ref = useDialogA11y({ onEscape: () => { if (menuOpen) setMenuOpen(false); else onLater() }, locked: busy })

  const therapist = who === 'same' ? 'same' : picked?.id || '' // '' = nobody chosen yet: calendar greyed

  const load = useCallback(async (m, t) => {
    const mine = ++seq.current // a slower answer for an earlier choice is ignored
    if (!t) { setDays({}); setDate(''); return }
    try {
      const query = { month: m, ...(t === 'same' ? {} : { therapist: t }) }
      const d = (await authFetch(`/api/reschedule/requests/${item.id}/slots`, { query })).days
      if (mine !== seq.current) return
      setDays(d)
      const firstOpen = Object.keys(d).find((k) => d[k].some((s) => !s.taken))
      // Nothing left this month: look at the next one once, so the guardian does not face an empty calendar.
      if (!firstOpen && !moved.current && m === thisMonth) { moved.current = true; setMonth(shift(m, 1)); return }
      setDate((cur) => (cur && d[cur]?.some((s) => !s.taken) ? cur : firstOpen || ''))
    } catch (e) {
      if (mine !== seq.current) return
      setDays({}); setError(e.message || 'Could not load the open times.')
    }
  }, [item.id, thisMonth])
  useEffect(() => { setDays(null); setStart(''); load(month, therapist) }, [month, therapist, load])

  const loadTherapists = useCallback(() => {
    setListError('')
    authFetch(`/api/reschedule/requests/${item.id}/therapists`)
      .then((d) => setTherapists(d.items || []))
      .catch((e) => { setTherapists([]); setListError(e.message || 'Could not load the therapists.') })
  }, [item.id])
  useEffect(() => { if (who === 'other' && therapists === null) loadTherapists() }, [who, therapists, loadTherapists])

  // A new choice of person clears the chosen date and time.
  const reset = () => { setDate(''); setStart(''); setError(''); moved.current = false; setMonth(thisMonth) }
  const chooseWho = (w) => { if (w === who) return; setWho(w); setMenuOpen(false); reset() }
  const choosePerson = (t) => { if (t.id === picked?.id) return; setPicked(t); reset() }

  const confirm = async () => {
    setBusy(true); setError('')
    try {
      onDone(await authFetch(`/api/reschedule/requests/${item.id}/confirm`, { method: 'POST', body: { date, start, ...(who === 'other' ? { therapistId: picked.id } : {}) } }))
    } catch (e) {
      setError(e.message || 'Could not confirm that time.'); setBusy(false)
      if (e.code === 'SLOT_TAKEN') { setStart(''); load(month, therapist) }
      if (e.code === 'THERAPIST_UNAVAILABLE') { setPicked(null); setTherapists(null) }
    }
  }

  const ready = Boolean(therapist)
  const times = (ready && date && days?.[date]) || []
  const slot = times.find((s) => s.start === start)
  const withName = who === 'same' ? item.therapistName : picked?.name
  const [y, m] = month.split('-').map(Number)
  const blanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const serviceWord = String(item.service || '').toLowerCase() === 'session' ? '' : `${item.service} `

  return (
    <div className="rs-overlay">
      <div ref={ref} className="rs-card wide pr-card" role="dialog" aria-modal="true" aria-labelledby="pr-title" tabIndex={-1}>
        <div className="rs-head">
          <div><h2 id="pr-title" className="rs-title">Your appointment needs a new time</h2><p className="rs-sub">Pick who you would like to see, then a date and time.</p></div>
          <button type="button" className="rs-x" onClick={onLater} aria-label="Close and remind me later"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="pr-why">
          <span aria-hidden="true"><RefreshCw size={20} /></span>
          <div><b>{item.therapistName} needs to reschedule</b><small>Was {day(item.original.date)} at {clock(item.original.start)} · {item.service} session · Reason: {item.reason}</small>{item.message && <small className="pr-why-msg">&quot;{item.message}&quot;</small>}</div>
        </div>
        {item.linkValid === false && <p className="rs-error">That email link is no longer valid, but you can still choose a new time here.</p>}

        <p className="rs-label" id="pr-who">Who would you like to see?</p>
        <div className="pr-who" role="radiogroup" aria-labelledby="pr-who">
          <button type="button" role="radio" aria-checked={who === 'same'} className={`pr-choice${who === 'same' ? ' on' : ''}`} onClick={() => chooseWho('same')}>
            <Face name={item.therapistName} tone="blue" />
            <span className="pr-choice-text"><b>Same therapist</b><small>{item.therapistName}, {item.therapistRole}</small><i>Keeps continuity</i></span>
            <span className="pr-radio" aria-hidden="true" />
          </button>
          <button type="button" role="radio" aria-checked={who === 'other'} className={`pr-choice${who === 'other' ? ' on' : ''}`} onClick={() => chooseWho('other')}>
            <span className="pr-face violet" aria-hidden="true"><UserRound size={19} /></span>
            <span className="pr-choice-text"><b>Different therapist</b><small>Pick another available {serviceWord}therapist</small></span>
            <span className="pr-radio" aria-hidden="true" />
          </button>
        </div>

        {who === 'other' && <TherapistSelect list={therapists} value={picked} open={menuOpen} setOpen={setMenuOpen} onPick={choosePerson} error={listError} />}

        <div className={`pr-grid${ready ? '' : ' waiting'}`}>
          <div>
            <div className="pr-month"><h3 aria-live="polite">{new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })}</h3>
              <span><button type="button" onClick={() => { setDate(''); setMonth(shift(month, -1)) }} disabled={!ready || month <= thisMonth} aria-label="Previous month"><ChevronLeft size={16} aria-hidden="true" /></button>
                <button type="button" onClick={() => { setDate(''); setMonth(shift(month, 1)) }} disabled={!ready || month >= shift(thisMonth, 3)} aria-label="Next month"><ChevronRight size={16} aria-hidden="true" /></button></span></div>
            <div className="pr-cal" aria-busy={days === null}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="pr-dow" aria-hidden="true">{d}</span>)}
              {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: count }, (_, i) => {
                const key = `${month}-${String(i + 1).padStart(2, '0')}`
                const open = ready && Boolean(days?.[key]?.some((s) => !s.taken))
                return <button key={key} type="button" className={`pr-day${open ? ' open' : ''}${ready && date === key ? ' on' : ''}`} disabled={!open} aria-pressed={date === key} aria-label={`${day(key)}${open ? ', has open times' : ', not available'}`} onClick={() => { setDate(key); setStart(''); setError('') }}>{i + 1}</button>
              })}
            </div>
          </div>
          <div>
            <p className="rs-label pr-times-label">{!ready ? 'Available times' : date ? `Available times · ${day(date)}` : days === null ? 'Loading open times…' : 'No open times this month'}</p>
            {!ready
              ? <p className="pr-times-empty">Select a therapist to see open times</p>
              : (
                <div className="pr-times">
                  {times.map((s) => <button key={s.start} type="button" disabled={s.taken} aria-pressed={start === s.start} className={start === s.start ? 'on' : ''} aria-label={`${clock(s.start)}${s.taken ? ', already taken' : ''}`} onClick={() => { setStart(s.start); setError('') }}>{clock(s.start)}</button>)}
                </div>
              )}
            {times.some((s) => s.taken) && <p className="pr-hint">Struck-out times are already taken.</p>}
          </div>
        </div>

        {slot && <div className="pr-selected"><b><Calendar size={15} aria-hidden="true" />{day(date)} · {range(slot.start, slot.end)}</b><span>with {withName}</span></div>}
        {/* Matches how the app works: a therapist with an appointment for the child can read earlier session notes. */}
        {who === 'other' && <p className="pr-info"><Info size={17} aria-hidden="true" />Your child&apos;s session history is shared with the new therapist so care continues smoothly.</p>}
        <p className="pr-foot">Choose by {new Date(item.expiresAt).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })}. Your payment carries over, no extra charge. Cannot make any time? <button type="button" onClick={onClinic}>Message the clinic</button></p>
        <p className="rs-error" role="alert">{error}</p>
        <div className="rs-actions pr-actions">
          <button type="button" className="rs-btn ghost" onClick={onLater} disabled={busy}>Remind me later</button>
          <button type="button" className="rs-btn primary" onClick={confirm} disabled={!ready || !slot || busy}>{busy ? 'Confirming…' : 'Confirm new time'}</button>
        </div>
      </div>
    </div>
  )
}

function Done({ result, onClose, onView }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const { next, original, reassigned } = result
  return (
    <div className="rs-overlay">
      <div ref={ref} className="rs-card small center" role="dialog" aria-modal="true" aria-labelledby="pr-done" tabIndex={-1}>
        <span className="rs-icon ok" aria-hidden="true"><Check size={34} /></span>
        <h2 id="pr-done" className="rs-title">New time confirmed</h2>
        <p className="rs-sub">{result.patientName.split(' ')[0]} is booked with {result.therapistName}. We emailed you the details and told {reassigned ? 'both therapists' : 'your therapist'}.</p>
        <div className="pr-new"><span>NEW APPOINTMENT</span><b>{day(next.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · {range(next.start, next.end)}</b><small>{result.service} session · with {result.therapistName} · {result.place}</small><s>{day(original.date)} · {clock(original.start)}{reassigned ? ` with ${result.originalTherapistName}` : ''}</s></div>
        <div className="rs-actions"><button type="button" className="rs-btn ghost" onClick={onView}>View appointments</button><button type="button" className="rs-btn primary" onClick={onClose} data-autofocus>Done</button></div>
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
