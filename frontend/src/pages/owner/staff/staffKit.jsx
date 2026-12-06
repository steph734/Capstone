import { useEffect, useRef, useState, useCallback } from 'react'
import useDialogA11y from '../../../components/payments/useDialogA11y'

// Small shared pieces for the Owner > Staff page (list, applications, modals). Styles: StaffDirectory.css (prefix sd-).

export const PAGE_SIZE = { web: 6, tablet: 6, mobile: 4 } // staff per page; change here
export const DEFAULT_SORT = 'firstName_asc'
export const SORT_OPTIONS = [
  { group: 'First name', value: 'firstName_asc', label: 'A to Z', full: 'First name A to Z' },
  { group: 'First name', value: 'firstName_desc', label: 'Z to A', full: 'First name Z to A' },
  { group: 'Last name', value: 'lastName_asc', label: 'A to Z', full: 'Last name A to Z' },
  { group: 'Last name', value: 'lastName_desc', label: 'Z to A', full: 'Last name Z to A' },
  { group: 'Date hired', value: 'hired_desc', label: 'Newest first', full: 'Date hired, newest first' },
  { group: 'Date hired', value: 'hired_asc', label: 'Oldest first', full: 'Date hired, oldest first' },
]
export const PRESETS = [['any', 'Any date'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']]
export const SPECIALTIES = [
  ['Speech', 'Speech Therapist'], ['Occupational', 'Occupational Therapist'], ['Physical', 'Physical Therapist'],
  ['Behavior', 'Behavior Therapist'], ['Developmental', 'Developmental Therapist'], ['Psychologist', 'Psychologist'],
]
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contract', 'Locum']

// Clinic days (Asia/Manila) as YYYY-MM-DD.
export const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export function presetRange(preset) {
  const today = manilaToday()
  if (preset === 'today') return { from: today, to: today }
  if (preset === 'week') { const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); const start = addDays(today, -((dow + 6) % 7)); return { from: start, to: addDays(start, 6) } } // Monday to Sunday
  if (preset === 'month') { const [y, m] = today.split('-').map(Number); return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` } }
  return { from: '', to: '' }
}
export const fmtDay = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—')
const shortDay = (iso, withYear) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }) : '')
export function dateLabel(preset, from, to) {
  if (preset === 'any' || (!from && !to)) return 'Any date'
  if (preset === 'today') return 'Today'
  if (preset === 'week') return 'This week'
  if (preset === 'month') return 'This month'
  return from && to ? (from === to ? shortDay(from, true) : `${shortDay(from)} to ${shortDay(to)}`) : from ? `From ${shortDay(from)}` : `Until ${shortDay(to)}`
}
export const rangeError = (d) => (d.preset === 'custom' && d.from && d.to && d.from > d.to ? 'The "from" date cannot be after the "to" date.' : '')

export const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
// "T-725926" -> "T-•••26"  (table only; the view modal shows the full id)
export function maskId(id) {
  if (!id) return '—'
  const s = String(id)
  const m = s.match(/^([A-Za-z]+-)?(.+)$/)
  return m[2].length <= 3 ? s : `${m[1] || ''}${'•'.repeat(m[2].length - 2)}${m[2].slice(-2)}`
}

// 1 2 3 4 … 16
export function pageList(page, pages) {
  const set = new Set([1, pages])
  for (let i = page - 2; i <= page + 2; i += 1) if (i >= 1 && i <= pages) set.add(i)
  const sorted = [...set].sort((a, b) => a - b)
  const out = []
  sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push(n - sorted[i - 1] === 2 ? sorted[i - 1] + 1 : `gap${n}`); out.push(n) })
  return out
}
export function Pagination({ page, pages, total, size, busy, onPage, noun = 'staff' }) {
  const from = total ? (page - 1) * size + 1 : 0
  const to = Math.min(total, page * size)
  return (
    <div className="sd-pager">
      <p className="sd-pager-info">Showing {from} to {to} of {total} {noun}</p>
      <nav className="sd-pager-nav" aria-label="Staff pages">
        <button type="button" className="sd-pg" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">&lsaquo;</button>
        <span className="sd-pg-mobile" aria-hidden="true">Page {page} of {pages} &middot; {total} {noun}</span>
        {pageList(page, pages).map((n) => (typeof n === 'string'
          ? <span key={n} className="sd-pg-gap" aria-hidden="true">&hellip;</span>
          : <button key={n} type="button" disabled={busy} className={`sd-pg num${n === page ? ' on' : ''}`} aria-current={n === page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</button>))}
        <button type="button" className="sd-pg" disabled={busy || page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">&rsaquo;</button>
      </nav>
    </div>
  )
}

export function useMedia(query) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches))
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return undefined
    const fn = () => setOn(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [query])
  return on
}

// Closes a dropdown on Esc or an outside click.
export function usePopover(open, onClose, ref) {
  useEffect(() => {
    if (!open) return undefined
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(true) } }
    const click = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(false) }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', click)
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', click) }
  }, [open, onClose, ref])
}

// One dialog frame for everything on this page: dim overlay, focus trap, Esc, click outside. `sheet` = bottom sheet on phones.
export function Modal({ label, onClose, locked = false, className = '', children }) {
  const ref = useDialogA11y({ onEscape: onClose, locked })
  return (
    <div className="sd-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose() }}>
      <div ref={ref} className={`sd-modal ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </div>
  )
}

// A tiny toast: const [toast, show] = useToast();  show('Changes saved');  {toast}
export function useToast() {
  const [msg, setMsg] = useState('')
  const timer = useRef(null)
  const show = useCallback((m) => { setMsg(m); clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(''), 3500) }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [msg ? <div className="sd-toast" role="status" aria-live="polite">{msg}</div> : null, show]
}

export function StaffAvatar({ name, src, size = 40, tone = 'dark' }) {
  const [broken, setBroken] = useState(false)
  const style = { width: size, height: size, fontSize: Math.round(size * 0.36) }
  if (src && !broken) return <img className="sd-avatar" style={style} src={src} alt="" onError={() => setBroken(true)} />
  return <span className={`sd-avatar ${tone}`} style={style} aria-hidden="true">{initials(name)}</span>
}
