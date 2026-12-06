import { useEffect, useRef, useState, useCallback } from 'react'
import { CalendarDays, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Check, X, SlidersHorizontal, AlertCircle } from 'lucide-react'
import { authFetch } from '../../../utils/session'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import { PRESETS, presetRange, dateLabel, fmtDay } from '../../owner/staff/staffKit'
import './patientList.css'

// Pieces of the Notes & Progress patient list: server-paged data hook, Sort and Booking date menus, pagination, pills.
// Styles: patientList.css (prefix pl-).

export const PAGE_SIZE = { web: 5, tablet: 4, mobile: 4 } // patients per page; change here
export const DEFAULT_SORT = 'firstName_asc'
export const SORT_OPTIONS = [
  { group: 'First name', value: 'firstName_asc', label: 'A to Z', full: 'First name A to Z' },
  { group: 'First name', value: 'firstName_desc', label: 'Z to A', full: 'First name Z to A' },
  { group: 'Last name', value: 'lastName_asc', label: 'A to Z', full: 'Last name A to Z' },
  { group: 'Last name', value: 'lastName_desc', label: 'Z to A', full: 'Last name Z to A' },
  { group: 'Booking date', value: 'booking_asc', label: 'Soonest first', full: 'Booking date, soonest first' },
  { group: 'Booking date', value: 'booking_desc', label: 'Latest first', full: 'Booking date, latest first' },
]
export const BOOKING_KINDS = [['', 'Any booking'], ['upcoming', 'Upcoming'], ['past', 'Past'], ['none', 'No booking']]
export const TAB_KEYS = { All: 'all', 'Needs signing': 'needs_signing', Signed: 'signed', 'No notes': 'no_notes', Shared: 'shared', 'Shared with me': 'with_me' }
export const SERVER_TABS = ['all', 'needs_signing', 'signed', 'no_notes']

export function useViewportSize() {
  const get = () => (typeof window === 'undefined' ? 'web' : window.innerWidth <= 639 ? 'mobile' : window.innerWidth <= 1023 ? 'tablet' : 'web')
  const [size, setSize] = useState(get)
  useEffect(() => { const on = () => setSize(get()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on) }, [])
  return size
}

// One page of the therapist's own patients from the server. Keeps the previous page on screen while the next one loads.
export function usePatientsPage({ query, limit, selected, refreshKey, enabled }) {
  const [state, setState] = useState({ data: null, loading: true, error: '' })
  const [retryKey, setRetryKey] = useState(0)
  const key = JSON.stringify([query, limit, selected, refreshKey, retryKey])
  useEffect(() => {
    if (!enabled) return undefined
    const ctl = new AbortController()
    setState((s) => ({ ...s, loading: true, error: '' }))
    authFetch('/api/therapist/patients-notes', { query: Object.fromEntries(Object.entries({ ...query, limit, selected }).filter(([, v]) => v !== undefined && v !== null && v !== '')), signal: ctl.signal })
      .then((data) => { if (!ctl.signal.aborted) setState({ data, loading: false, error: '' }) })
      .catch((err) => { if (!ctl.signal.aborted && err?.name !== 'AbortError') setState((s) => ({ ...s, loading: false, error: err?.message || 'Could not load your patients.' })) })
    return () => ctl.abort()
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, retry: useCallback(() => setRetryKey((k) => k + 1), []) }
}

function useOutside(ref, open, close) {
  useEffect(() => {
    if (!open) return undefined
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) close() }
    const key = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open, close, ref])
}

export function SortOptions({ value, onPick }) {
  const groups = [...new Set(SORT_OPTIONS.map((o) => o.group))]
  return (
    <div role="radiogroup" aria-label="Sort patients">
      {groups.map((g) => (
        <div key={g} className="pl-sort-group">
          <p className="pl-group-label">{g}</p>
          {SORT_OPTIONS.filter((o) => o.group === g).map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={`pl-opt${value === o.value ? ' on' : ''}`} onClick={() => onPick(o.value)}>
              <span>{o.label}</span>{value === o.value && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

export function SortMenu({ value, onPick }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useOutside(ref, open, useCallback(() => setOpen(false), []))
  const cur = SORT_OPTIONS.find((o) => o.value === value) || SORT_OPTIONS[0]
  return (
    <div className="pl-menu" ref={ref}>
      <button type="button" className="pl-trigger" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ArrowUpDown size={15} aria-hidden="true" /><span className="pl-trigger-text">Sort: {cur.full}</span><ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && <div className="pl-pop" role="dialog" aria-label="Sort patients"><SortOptions value={value} onPick={(v) => { onPick(v); setOpen(false) }} /></div>}
    </div>
  )
}

// Presets, upcoming / past / none, and an exact FROM and TO. `value` = { preset, from, to, kind }. Apply sends all four back.
export function BookingDatePanel({ value, onApply, onClear, inline = false }) {
  const [preset, setPreset] = useState(value.preset || 'any')
  const [from, setFrom] = useState(value.from || '')
  const [to, setTo] = useState(value.to || '')
  const [kind, setKind] = useState(value.kind || '')
  const bad = from && to && from > to
  const pick = (p) => { setPreset(p); if (p !== 'custom') { const r = presetRange(p); setFrom(r.from); setTo(r.to) } }
  return (
    <div className="pl-date">
      <p className="pl-group-label">Booking date</p>
      <div className="pl-chips" role="radiogroup" aria-label="Date range">
        {PRESETS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={preset === k} className={`pl-chip${preset === k ? ' on' : ''}`} onClick={() => pick(k)}>{label}</button>)}
      </div>
      <p className="pl-group-label">Show</p>
      <div className="pl-radios" role="radiogroup" aria-label="Booking type">
        {BOOKING_KINDS.map(([k, label]) => <button key={k || 'any'} type="button" role="radio" aria-checked={kind === k} className={`pl-radio${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}><i aria-hidden="true" />{label}</button>)}
      </div>
      <div className="pl-range">
        <label>FROM<input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPreset('custom') }} /></label>
        <label>TO<input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPreset('custom') }} /></label>
      </div>
      {bad && <p className="pl-err" role="alert">The "from" date cannot be after the "to" date.</p>}
      <div className="pl-date-actions">
        <button type="button" className="pl-btn ghost" onClick={() => { onClear(); }}>Clear</button>
        <button type="button" className="pl-btn" disabled={bad} onClick={() => onApply({ preset: !from && !to ? 'any' : preset, from, to, kind })}>{inline ? 'Done' : 'Apply'}</button>
      </div>
    </div>
  )
}

export function bookingLabel(f) {
  const base = dateLabel(f.preset || 'any', f.from, f.to)
  const kind = BOOKING_KINDS.find(([k]) => k === (f.kind || ''))
  return f.kind ? `${kind[1]}${base === 'Any date' ? '' : `, ${base}`}` : base
}

export function BookingDateMenu({ value, onApply, onClear }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useOutside(ref, open, useCallback(() => setOpen(false), []))
  const active = Boolean(value.from || value.to || value.kind)
  return (
    <div className="pl-menu" ref={ref}>
      <button type="button" className={`pl-trigger${active ? ' active' : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <CalendarDays size={15} aria-hidden="true" /><span className="pl-trigger-text">Booking: {bookingLabel(value)}</span><ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && <div className="pl-pop wide" role="dialog" aria-label="Booking date"><BookingDatePanel key={`${value.preset}${value.from}${value.to}${value.kind}`} value={value} onClear={() => { onClear(); setOpen(false) }} onApply={(v) => { onApply(v); setOpen(false) }} /></div>}
    </div>
  )
}

export function Pagination({ page, pages, total, onPage, label = 'patients' }) {
  const nums = []
  for (let n = 1; n <= pages; n += 1) if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n)
  const out = []
  nums.forEach((n, i) => { if (i && n - nums[i - 1] > 1) out.push(`gap${n}`); out.push(n) })
  return (
    <nav className="pl-pager" aria-label="Patient pages">
      <p className="pl-pager-count" aria-live="polite">Page {page} of {pages} · {total} {total === 1 ? label.replace(/s$/, '') : label}</p>
      {pages > 1 && (
        <div className="pl-pager-btns">
          <button type="button" className="pl-pg" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} aria-hidden="true" /></button>
          {out.map((n) => (typeof n === 'string' ? <span key={n} className="pl-gap" aria-hidden="true">…</span> : <button key={n} type="button" className={`pl-pg${n === page ? ' on' : ''}`} aria-current={n === page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</button>))}
          <button type="button" className="pl-pg" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={16} aria-hidden="true" /></button>
        </div>
      )}
    </nav>
  )
}

const dayFull = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '')
// Right column of a patient row: a small caps label and one date chip. Nothing in it wraps.
export function BookingPills({ item }) {
  if (!item) return null
  const { nextBooking: n, lastSession: l } = item
  const [label, chip, kind] = n ? ['Next booking', `${dayFull(n.date)} · ${n.time}`, 'next'] : l ? ['Last session', `${dayFull(l.date)} · ${l.time}`, 'last'] : ['Booking', 'No booking yet', 'none']
  return (
    <span className="pl-side">
      <span className="pl-side-label">{label}</span>
      <span className={`pl-date-chip ${kind}`}><CalendarDays size={12} aria-hidden="true" />{chip}</span>
    </span>
  )
}

export function BookingTiles({ item }) {
  const n = item?.nextBooking, l = item?.lastSession
  return (
    <div className="pl-tiles">
      <div className="pl-tile"><span>NEXT BOOKING</span><b>{n ? `${fmtDay(n.date)} · ${n.time}` : 'No upcoming booking'}</b></div>
      <div className="pl-tile"><span>LAST SESSION</span><b>{l ? fmtDay(l.date) : 'No completed session yet'}</b></div>
    </div>
  )
}

export function ListSkeleton({ rows }) {
  return <div className="pl-skel" aria-busy="true" aria-label="Loading patients">{Array.from({ length: rows }, (_, i) => <div key={i} className="pl-skel-row"><i /><span><b /><em /></span></div>)}</div>
}
export function ListError({ message, onRetry }) {
  return <div className="pl-state" role="alert"><AlertCircle size={22} aria-hidden="true" /><p>{message}</p><button type="button" className="pl-btn" onClick={onRetry}>Try again</button></div>
}

// Phone / tablet: sort and booking date together in a bottom sheet.
export function FiltersSheet({ sort, booking, onApply, onClose }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const [s, setS] = useState(sort)
  const [b, setB] = useState(booking)
  return (
    <div className="pl-sheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="pl-sheet" role="dialog" aria-modal="true" aria-label="Filters" tabIndex={-1}>
        <div className="pl-sheet-head"><h3>Filters</h3><button type="button" className="pl-x" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button></div>
        <SortOptions value={s} onPick={setS} />
        <BookingDatePanel key="sheet" inline value={b} onClear={() => { setB({ preset: 'any', from: '', to: '', kind: '' }); onApply({ sort: s, booking: { preset: 'any', from: '', to: '', kind: '' } }) }} onApply={(v) => { onApply({ sort: s, booking: v }) }} />
      </div>
    </div>
  )
}
export { SlidersHorizontal }
