import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpDown, CalendarDays, ChevronDown, ChevronRight, Filter, Home, LayoutGrid, List as ListIcon, MoreHorizontal, UserCog, Users } from 'lucide-react'
import OwnerPageShell from './OwnerPageShell'
import { getOwnerMenuItems } from './ownerSidebarConfig'
import { authFetch } from '../../utils/session'
import './OwnerPatientsPage.css'

// Clinical status isn't tracked, so status reflects activity: a session in the last 60 days
// or one booked ahead (Active), no recent sessions (Inactive), or never booked (New).
const STATUS_CONFIG = {
  Active:   { cls: 'op-pill-green', dot: 'op-dot-green' },
  Inactive: { cls: 'op-pill-amber', dot: 'op-dot-yellow' },
  New:      { cls: 'op-pill-blue', dot: 'op-dot-blue' },
}

const FILTERS = ['All', 'Active', 'Inactive', 'New']

const fmtDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
function fmtVisit(iso) {
  if (!iso) return '—'
  const days = Math.round((new Date(new Date().toDateString()) - new Date(`${iso}T00:00:00`)) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 14) return `${days} days ago`
  return fmtDate(iso)
}
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

// Soft background + dark text pairs (contrast >= 4.5). The pair is picked from the patient id so it never changes.
const AV_COLORS = [['#E3EEFF', '#1E4A9C'], ['#EDE3FF', '#5B2FA8'], ['#FFE3EE', '#A3174F'], ['#DDF3E6', '#1F6B3A'], ['#FFF1D0', '#7A4E00'], ['#DDF3F5', '#0E6670'], ['#F6E8DC', '#8A4B12']]
const avatarColor = (id) => { let h = 0; String(id ?? '').split('').forEach((c) => { h = (h * 31 + c.charCodeAt(0)) >>> 0 }); return AV_COLORS[h % AV_COLORS.length] }
const sessionsText = (n) => `${n ?? 0} ${n === 1 ? 'session' : 'sessions'}`

function Avatar({ patient, className, size }) {
  const [broken, setBroken] = useState(false)
  if (patient.avatar && !broken) return <img src={patient.avatar} alt={patient.name} className={className} onError={() => setBroken(true)} />
  const [bg, fg] = avatarColor(patient.id ?? patient.name)
  return (
    <span className={className} style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: bg, color: fg, fontWeight: 800, fontSize: size * 0.36, flex: 'none' }} role="img" aria-label={patient.name}>
      {initials(patient.name)}
    </span>
  )
}

function ProfileModal({ patient, onClose }) {
  const sc = STATUS_CONFIG[patient.status] || STATUS_CONFIG.Active
  return (
    <div className="op-modal-backdrop" onClick={onClose}>
      <div className="op-profile-modal" onClick={(e) => e.stopPropagation()}>
        <div className="op-profile-hero">
          <button className="op-profile-close" onClick={onClose} aria-label="Close">✕</button>
          <Avatar patient={patient} className="op-profile-avatar" size={88} />
          <div className="op-profile-id">
            <h2 className="op-profile-name">{patient.name}</h2>
            <p className="op-profile-meta">{patient.age != null ? `Age ${patient.age}` : 'Age not recorded'}{patient.condition ? <> &nbsp;·&nbsp; {patient.condition}</> : null}</p>
          </div>
          <span className={`op-pill ${sc.cls}`}>{patient.status}</span>
        </div>

        <div className="op-profile-body">
          <h4 className="op-section-title">Patient Details</h4>
          <div className="op-detail-grid">
            <div className="op-detail-row">
              <span className="op-detail-lbl">Branch</span>
              <span className="op-detail-val">{patient.branch || 'Unassigned'}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Assigned Therapist</span>
              <span className="op-detail-val">{patient.therapist || 'Not assigned'}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Guardian</span>
              <span className="op-detail-val">{patient.guardian || '—'}{patient.guardianRelationship ? ` (${patient.guardianRelationship})` : ''}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Contact</span>
              <span className="op-detail-val">{patient.contact || '—'}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Joined</span>
              <span className="op-detail-val">{fmtDate(patient.joined)}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Total Sessions</span>
              <span className="op-detail-val">{patient.sessions}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Last Visit</span>
              <span className="op-detail-val">{fmtVisit(patient.lastVisit)}</span>
            </div>
            <div className="op-detail-row">
              <span className="op-detail-lbl">Next Session</span>
              <span className="op-detail-val">{fmtDate(patient.nextSession)}</span>
            </div>
            <div className="op-detail-row"><span className="op-detail-lbl">Email</span><span className="op-detail-val">{patient.email || '—'}</span></div>
            <div className="op-detail-row op-detail-wide"><span className="op-detail-lbl">Address</span><span className="op-detail-val">{patient.address || '—'}</span></div>
          </div>
          <p className="op-notes-box">Clinical notes are encrypted and only visible to the assigned therapist.</p>
        </div>

        <div className="op-modal-footer">
          <button className="op-btn-cancel" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

const PAGE_SIZE = { web: 8, tablet: 8, mobile: 8, grid: 9 } // patients per page; change here
const DEFAULT_SORT = 'firstName_asc'
const SORT_OPTIONS = [
  { group: 'First name', value: 'firstName_asc', label: 'A to Z', full: 'First name A to Z' },
  { group: 'First name', value: 'firstName_desc', label: 'Z to A', full: 'First name Z to A' },
  { group: 'Last name', value: 'lastName_asc', label: 'A to Z', full: 'Last name A to Z' },
  { group: 'Last name', value: 'lastName_desc', label: 'Z to A', full: 'Last name Z to A' },
]
const PRESETS = [['any', 'Any date'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']]
const STATUS_STYLE = {
  Active: { cls: 'op-pill-green', dot: 'op-dot-green' },
  Inactive: { cls: 'op-pill-amber', dot: 'op-dot-yellow' },
  New: { cls: 'op-pill-blue', dot: 'op-dot-blue' },
}

// Clinic days (Asia/Manila) as YYYY-MM-DD.
const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
function presetRange(preset) {
  const today = manilaToday()
  if (preset === 'today') return { from: today, to: today }
  if (preset === 'week') { const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); const start = addDays(today, -((dow + 6) % 7)); return { from: start, to: addDays(start, 6) } } // Monday to Sunday
  if (preset === 'month') { const [y, m] = today.split('-').map(Number); return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` } }
  return { from: '', to: '' }
}
const shortDay = (iso, withYear) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }) : '')
function dateLabel(preset, from, to) {
  if (preset === 'any' || (!from && !to)) return 'Any date'
  if (preset === 'today') return 'Today'
  if (preset === 'week') return 'This week'
  if (preset === 'month') return 'This month'
  return from && to ? (from === to ? shortDay(from, true) : `${shortDay(from)} to ${shortDay(to)}`) : from ? `From ${shortDay(from)}` : `Until ${shortDay(to)}`
}

// 1 2 3 4 … 16: the first page, the last page and up to two pages either side of the current one.
function pageList(page, pages) {
  const set = new Set([1, pages])
  for (let i = page - 2; i <= page + 2; i += 1) if (i >= 1 && i <= pages) set.add(i)
  const sorted = [...set].sort((a, b) => a - b)
  const out = []
  sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push(n - sorted[i - 1] === 2 ? sorted[i - 1] + 1 : `gap${n}`); out.push(n) })
  return out
}
function Pagination({ page, pages, total, size, busy, onPage }) {
  const from = total ? (page - 1) * size + 1 : 0
  const to = Math.min(total, page * size)
  return (
    <div className="op-pager">
      <p className="op-pager-info">Showing {from} to {to} of {total} patients</p>
      <nav className="op-pager-nav" aria-label="Patients pages">
        <button type="button" className="op-pg" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">&lsaquo;</button>
        <span className="op-pg-mobile" aria-hidden="true">Page {page} of {pages} &middot; {total} patients</span>
        {pageList(page, pages).map((n) => (typeof n === 'string'
          ? <span key={n} className="op-pg-gap" aria-hidden="true">&hellip;</span>
          : <button key={n} type="button" disabled={busy} className={`op-pg num${n === page ? ' on' : ''}`} aria-current={n === page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</button>))}
        <button type="button" className="op-pg" disabled={busy || page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">&rsaquo;</button>
      </nav>
    </div>
  )
}

function useMedia(query) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches)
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
function usePopover(open, onClose, ref) {
  useEffect(() => {
    if (!open) return undefined
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(true) } }
    const click = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(false) }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', click)
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', click) }
  }, [open, onClose, ref])
}

// The "Booking date" pills and FROM / TO fields. Shared by the dropdown and the phone sheet.
function BookingFields({ draft, setDraft, error }) {
  const pick = (preset) => setDraft(preset === 'custom' ? { preset, from: draft.from || manilaToday(), to: draft.to || manilaToday() } : { preset, ...presetRange(preset) })
  return (
    <>
      <div className="op-pills" role="radiogroup" aria-label="Booking date">
        {PRESETS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={draft.preset === k} className={`op-pill-btn${draft.preset === k ? ' on' : ''}`} onClick={() => pick(k)}>{l}</button>)}
      </div>
      {draft.preset !== 'any' && (
        <div className="op-dates">
          <label><span>From</span><input type="date" value={draft.from} max={draft.to || undefined} disabled={draft.preset !== 'custom'} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
          <label><span>To</span><input type="date" value={draft.to} min={draft.from || undefined} disabled={draft.preset !== 'custom'} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        </div>
      )}
      {error && <p className="op-field-error" role="alert">{error}</p>}
    </>
  )
}
const rangeError = (d) => (d.preset === 'custom' && d.from && d.to && d.from > d.to ? 'The "from" date cannot be after the "to" date.' : '')

function SortOptions({ value, onPick, listRef }) {
  const onKey = (e) => {
    const radios = [...(listRef.current?.querySelectorAll('[role="radio"]') || [])]
    const i = radios.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); radios[(i + (e.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length]?.focus() }
  }
  return (
    <div ref={listRef} role="radiogroup" aria-label="Sort by" onKeyDown={onKey} className="op-sort-list">
      {['First name', 'Last name'].map((g) => (
        <div key={g} className="op-sort-group">
          <h4>{g}</h4>
          {SORT_OPTIONS.filter((o) => o.group === g).map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} data-sort={o.value} className={`op-radio${value === o.value ? ' on' : ''}`} onClick={() => onPick(o.value)}>
              <span className="op-radio-dot" aria-hidden="true" />{o.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

function BookingDropdown({ preset, from, to, onApply }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ preset, from, to })
  const ref = useRef(null)
  const btn = useRef(null)
  usePopover(open, (refocus) => { setOpen(false); if (refocus) btn.current?.focus() }, ref)
  useEffect(() => { if (open) setDraft({ preset, from, to }) }, [open, preset, from, to])
  const err = rangeError(draft)
  const active = preset !== 'any'
  return (
    <div className="op-drop" ref={ref}>
      <button ref={btn} type="button" className={`op-dropbtn${active ? ' active' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <CalendarDays size={17} aria-hidden="true" /><span className="op-drop-k">Booking date</span><b>{dateLabel(preset, from, to)}</b>
        {active ? <span role="button" tabIndex={0} className="op-drop-x" aria-label="Clear booking date" onClick={(e) => { e.stopPropagation(); onApply({ preset: 'any', from: '', to: '' }) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onApply({ preset: 'any', from: '', to: '' }) } }}>&#10005;</span> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      {open && (
        <div className="op-panel" role="dialog" aria-label="Booking date">
          <h3>Booking date</h3>
          <BookingFields draft={draft} setDraft={setDraft} error={err} />
          <p className="op-help">Shows patients with a booking in this period.</p>
          <div className="op-panel-actions">
            <button type="button" className="op-btn-outline" onClick={() => { onApply({ preset: 'any', from: '', to: '' }); setOpen(false) }}>Clear</button>
            <button type="button" className="op-btn-solid" disabled={Boolean(err) || (draft.preset === 'custom' && !draft.from && !draft.to)} onClick={() => { onApply(draft); setOpen(false) }}>Apply</button>
          </div>
        </div>
      )}
    </div>
  )
}

function SortDropdown({ sort, onPick }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const btn = useRef(null)
  const list = useRef(null)
  usePopover(open, (refocus) => { setOpen(false); if (refocus) btn.current?.focus() }, ref)
  useEffect(() => { if (open) list.current?.querySelector('[aria-checked="true"]')?.focus() }, [open])
  const cur = SORT_OPTIONS.find((o) => o.value === sort) || SORT_OPTIONS[0]
  return (
    <div className="op-drop" ref={ref}>
      <button ref={btn} type="button" className="op-dropbtn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ArrowUpDown size={17} aria-hidden="true" /><span className="op-drop-k">Sort by</span><b>{cur.full}</b><ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && <div className="op-panel sort" role="dialog" aria-label="Sort by"><SortOptions value={sort} listRef={list} onPick={(v) => { onPick(v); setOpen(false); btn.current?.focus() }} /></div>}
    </div>
  )
}

export default function OwnerPatientsPage({ user, onLogout, betaTier }) {
  const [params, setParams] = useSearchParams()
  const mobile = useMedia('(max-width: 639px)')
  const [view, setViewState] = useState(() => { try { return localStorage.getItem('ownerPatientsView') === 'grid' ? 'grid' : 'list' } catch { return 'list' } })
  const setView = (v) => { setViewState(v); try { localStorage.setItem('ownerPatientsView', v) } catch { /* storage blocked */ } }
  const gridView = view === 'grid' && !mobile
  const size = mobile ? PAGE_SIZE.mobile : gridView ? PAGE_SIZE.grid : PAGE_SIZE.web
  const q = params.get('q') || ''
  const status = FILTERS.includes(params.get('status')) ? params.get('status') : 'All'
  const branch = params.get('branch') || 'All'
  const sort = SORT_OPTIONS.some((o) => o.value === params.get('sort')) ? params.get('sort') : DEFAULT_SORT
  const preset = PRESETS.some(([k]) => k === params.get('preset')) ? params.get('preset') : 'any'
  const from = preset === 'any' ? '' : params.get('from') || ''
  const to = preset === 'any' ? '' : params.get('to') || ''
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1)

  // Change filters in the URL (refresh and Back keep them). Anything but the page itself sends you back to page 1.
  const update = (patch, keepPage) => setParams((old) => {
    const next = new URLSearchParams(old)
    Object.entries(patch).forEach(([k, v]) => { if (v === '' || v == null || v === 'All' || v === 'any' || (k === 'sort' && v === DEFAULT_SORT)) next.delete(k); else next.set(k, String(v)) })
    if (patch.preset === 'any') { next.delete('from'); next.delete('to') }
    if (!keepPage) next.delete('page')
    return next
  })

  const [searchText, setSearchText] = useState(q)
  useEffect(() => { setSearchText(q) }, [q])
  useEffect(() => { const t = setTimeout(() => { if (searchText.trim() !== q) update({ q: searchText.trim() }) }, 300); return () => clearTimeout(t) }, [searchText]) // eslint-disable-line react-hooks/exhaustive-deps

  const [data, setData] = useState({ items: [], total: 0, pages: 1, counts: null, branches: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [profilePt, setProfilePt] = useState(null)
  const [sheet, setSheet] = useState(false)
  const [sheetDraft, setSheetDraft] = useState({ preset, from, to })
  const gridRef = useRef(null)
  const reqId = useRef(0)

  const load = () => {
    const id = ++reqId.current
    setLoading(true); setError('')
    const qs = new URLSearchParams({ page: String(page), limit: String(size), sort })
    if (status !== 'All') qs.set('status', status)
    if (branch !== 'All') qs.set('branch', branch)
    if (q) qs.set('q', q)
    if (from) qs.set('bookingFrom', from)
    if (to) qs.set('bookingTo', to)
    authFetch(`/api/owner/patients?${qs}`)
      .then((d) => { if (id === reqId.current) setData(d) })
      .catch((err) => { if (id === reqId.current) setError(err.message || "Couldn't load patients") })
      .finally(() => { if (id === reqId.current) setLoading(false) })
  }
  useEffect(load, [page, size, q, status, branch, sort, from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  // A page past the end (a filter shrank the list): go to the last one.
  useEffect(() => { if (!loading && !error && page > data.pages) update({ page: data.pages }, true) }, [loading, error, page, data.pages]) // eslint-disable-line react-hooks/exhaustive-deps

  const goPage = (n) => { update({ page: n }, true); gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const applyDate = (d) => update({ preset: d.preset, from: d.from, to: d.to })
  const clearAll = () => { setSearchText(''); setParams(new URLSearchParams()) }

  const counts = data.counts || { total: 0, active: 0, inactive: 0, new: 0 }
  const BRANCHES = useMemo(() => ['All', ...(data.branches || [])], [data.branches])
  const chips = [
    ...(sort !== DEFAULT_SORT ? [{ key: 'sort', label: (SORT_OPTIONS.find((o) => o.value === sort) || {}).full, clear: () => update({ sort: DEFAULT_SORT }) }] : []),
    ...(preset !== 'any' ? [{ key: 'date', label: dateLabel(preset, from, to), clear: () => applyDate({ preset: 'any', from: '', to: '' }) }] : []),
    ...(branch !== 'All' ? [{ key: 'branch', label: branch, clear: () => update({ branch: 'All' }) }] : []),
  ]
  const filtered = chips.length > 0 || q || status !== 'All'
  const sheetErr = rangeError(sheetDraft)
  const openSheet = () => { setSheetDraft({ preset, from, to }); setSheet(true) }
  const sheetList = useRef(null)

  return (
    <OwnerPageShell
      user={user}
      onLogout={onLogout}
      className="op-shell"
      title="Patients"
      subtitle="Track patient activity across all branches"
      icon={<Users size={20} aria-hidden="true" />}
      menuItems={getOwnerMenuItems(betaTier)}
    >
      <div className="op-stats-strip" role="group" aria-label="Filter by status">
        {[
          ['op-stat-total', counts.total, 'Total patients', 'Total', 'All'],
          ['op-stat-active', counts.active, 'Active', 'Active', 'Active'],
          ['op-stat-review', counts.inactive, 'Inactive', 'Inactive', 'Inactive'],
          ['op-stat-new', counts.new, 'New (no sessions)', 'New', 'New'],
        ].map(([cls, n, long, short, tab]) => (
          <button key={tab} type="button" className={`op-stat-item ${cls}${status === tab ? ' sel' : ''}`} onClick={() => update({ status: tab })} aria-pressed={status === tab}>
            <span className="op-stat-bar" aria-hidden="true" />
            <span className="op-stat-num">{data.counts ? n : '\u2013'}</span>
            <span className="op-stat-lbl"><span className="op-long">{long}</span><span className="op-short">{short}</span></span>
          </button>
        ))}
      </div>

      <div className="op-toolbar">
        <div className="op-search-wrap">
          <svg className="op-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
          <input className="op-search" aria-label="Search patients" placeholder={mobile ? 'Search patients' : 'Search name, condition or guardian'} value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        </div>
        <button type="button" className="op-filters-btn" onClick={openSheet} aria-haspopup="dialog">
          <Filter size={18} aria-hidden="true" />Filters{chips.length > 0 && <span className="op-badge">{chips.length}</span>}
        </button>
        <div className="op-filter-tabs" role="tablist" aria-label="Patient status">
          {FILTERS.map((f) => { const n = f === 'All' ? counts.total : counts[f.toLowerCase()]; return <button key={f} type="button" role="tab" aria-selected={status === f} className={`op-filter-tab ${status === f ? 'active' : ''}`} onClick={() => update({ status: f })}>{f}{data.counts ? <span className="op-tabn"> {n}</span> : null}</button> })}
        </div>
        <div className="op-toolbar2">
          <BookingDropdown preset={preset} from={from} to={to} onApply={applyDate} />
          <SortDropdown sort={sort} onPick={(v) => update({ sort: v })} />
          <select className="op-branch-select" aria-label="Branch" value={branch} onChange={(e) => update({ branch: e.target.value })}>
            {BRANCHES.map((b) => <option key={b} value={b}>{b === 'All' ? 'All branches' : b}</option>)}
          </select>
        </div>
        <div className="op-viewtoggle" role="group" aria-label="View">
          <button type="button" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}><ListIcon size={16} aria-hidden="true" /> List</button>
          <button type="button" className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={16} aria-hidden="true" /> Grid</button>
        </div>
      </div>
      {chips.length > 0 && (
        <div className="op-chips" aria-label="Active filters">
          {chips.map((c) => <span key={c.key} className="op-chip">{c.label}<button type="button" onClick={c.clear} aria-label={`Remove ${c.label}`}>&#10005;</button></span>)}
        </div>
      )}

      <div ref={gridRef} aria-busy={loading} className="op-results">
        {error ? (
          <div className="op-state"><p>Couldn&apos;t load patients</p><button type="button" className="op-btn-solid" onClick={load}>Retry</button></div>
        ) : loading ? (
          <div className="opx-skels" aria-hidden="true">{Array.from({ length: size }, (_, i) => <div key={i} className="opx-skel" />)}</div>
        ) : data.items.length === 0 ? (
          <div className="op-state">
            <p><strong>{filtered ? 'No patients match' : 'No patients yet'}</strong><br />{filtered ? 'Try a different search or clear the filters.' : 'Patients will appear here once they are recorded.'}</p>
            {filtered && <button type="button" className="op-btn-solid" onClick={clearAll}>Clear filters</button>}
          </div>
        ) : mobile ? (
          <ul className="opx-mlist">
            {data.items.map((p) => {
              const sc = STATUS_STYLE[p.status] || STATUS_STYLE.Active
              return (
                <li key={p.id}>
                  <button type="button" className="opx-mrow" onClick={() => setProfilePt(p)} aria-label={`${p.name}, ${p.status}, ${sessionsText(p.sessions)}. Open profile`}>
                    <Avatar patient={p} className="opx-av" size={44} />
                    <span className="opx-mid">
                      <b>{p.name}</b>
                      <span>{p.age != null ? `Age ${p.age}` : 'Age n/a'} · <span className={p.branch ? 'opx-branch' : 'opx-muted'}>{p.branch || 'Unassigned'}</span></span>
                      <span className={p.therapist ? '' : 'opx-muted'}>{p.therapist || 'Not assigned'}</span>
                    </span>
                    <span className="opx-end"><span className={`opx-chip ${p.status}`}>{p.status}</span><span className="opx-sess">{sessionsText(p.sessions)}</span></span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : gridView ? (
          <div className="opx-grid">
            {data.items.map((p) => (
              <article key={p.id} className="opx-card" aria-label={p.name}>
                <div className="opx-card-top">
                  <Avatar patient={p} className="opx-av" size={48} />
                  <div className="opx-card-id"><h3>{p.name}</h3><span>{p.age != null ? `Age ${p.age}` : 'Age not recorded'}{p.condition ? ` · ${p.condition}` : ''}</span></div>
                  <span className={`opx-chip ${p.status}`}>{p.status}</span>
                </div>
                <p className="opx-card-line"><span className={p.branch ? 'opx-branch' : 'opx-muted'}>{p.branch || 'Unassigned'}</span> · <span className={p.therapist ? '' : 'opx-muted'}>{p.therapist || 'Not assigned'}</span></p>
                <div className="opx-strip"><span>Last <b>{p.lastVisit ? fmtDate(p.lastVisit) : '\u2014'}</b></span><span>Next <b>{p.nextSession ? fmtDate(p.nextSession) : '\u2014'}</b></span><span><b>{sessionsText(p.sessions)}</b></span></div>
                <button type="button" className="op-action-btn" onClick={() => setProfilePt(p)}>View profile</button>
              </article>
            ))}
          </div>
        ) : (
          <div className="opx-tablewrap">
            <table className="opx-table">
              <thead>
                <tr>
                  <th scope="col">Patient</th><th scope="col">Condition</th><th scope="col">Branch</th><th scope="col">Therapist</th>
                  <th scope="col">Last visit</th><th scope="col">Next</th><th scope="col" className="r">Sessions</th><th scope="col"><span className="opx-sr">Status</span></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} tabIndex={0} aria-label={`${p.name}, ${p.status}, ${sessionsText(p.sessions)}. Open profile`} onClick={() => setProfilePt(p)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setProfilePt(p) } }}>
                    <td><span className="opx-who"><Avatar patient={p} className="opx-av" size={44} /><span><b>{p.name}</b><small>{p.age != null ? `Age ${p.age}` : 'Age not recorded'}</small></span></span></td>
                    <td>{p.condition || '\u2014'}</td>
                    <td className={p.branch ? 'opx-branch' : 'opx-muted'}>{p.branch || 'Unassigned'}</td>
                    <td className={p.therapist ? '' : 'opx-muted'}>{p.therapist || 'Not assigned'}</td>
                    <td>{p.lastVisit ? fmtDate(p.lastVisit) : '\u2014'}</td>
                    <td>{p.nextSession ? fmtDate(p.nextSession) : '\u2014'}</td>
                    <td className="r"><b>{p.sessions}</b></td>
                    <td className="end"><span className={`opx-chip ${p.status}`}>{p.status}</span><ChevronRight size={16} aria-hidden="true" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!error && data.total > 0 && <Pagination page={Math.min(page, data.pages)} pages={data.pages} total={data.total} size={size} busy={loading} onPage={goPage} />}

      {sheet && (
        <div className="op-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSheet(false) }}>
          <div className="op-sheet" role="dialog" aria-modal="true" aria-label="Filters">
            <span className="op-handle" aria-hidden="true" />
            <div className="op-sheet-head"><h2>Filters</h2><button type="button" className="op-link" onClick={() => { setSheetDraft({ preset: 'any', from: '', to: '' }); update({ sort: DEFAULT_SORT, branch: 'All', preset: 'any', from: '', to: '' }) }}>Reset</button></div>
            <div className="op-sheet-body">
              <h4 className="op-cap">Booking date</h4>
              <BookingFields draft={sheetDraft} setDraft={(d) => { setSheetDraft(d); if (!rangeError(d)) applyDate(d) }} error={sheetErr} />
              <h4 className="op-cap">Sort by</h4>
              <div className="op-sort-flat" role="radiogroup" aria-label="Sort by" ref={sheetList}>
                {SORT_OPTIONS.map((o) => <button key={o.value} type="button" role="radio" aria-checked={sort === o.value} className={`op-radio${sort === o.value ? ' on' : ''}`} onClick={() => update({ sort: o.value })}><span className="op-radio-dot" aria-hidden="true" />{o.full}</button>)}
              </div>
              <h4 className="op-cap">Branch</h4>
              <select className="op-branch-select wide" aria-label="Branch" value={branch} onChange={(e) => update({ branch: e.target.value })}>
                {BRANCHES.map((b) => <option key={b} value={b}>{b === 'All' ? 'All branches' : b}</option>)}
              </select>
            </div>
            <button type="button" className="op-btn-solid big" onClick={() => setSheet(false)}>{loading ? 'Show patients' : `Show ${data.total} ${data.total === 1 ? 'patient' : 'patients'}`}</button>
          </div>
        </div>
      )}

      {mobile && (
        <nav className="opx-bottomnav" aria-label="Main">
          <Link to="/owner/dashboard"><Home size={22} aria-hidden="true" /><span>Home</span></Link>
          <Link to="/owner/appointments"><CalendarDays size={22} aria-hidden="true" /><span>Appts</span></Link>
          <Link to="/owner/patients" aria-current="page" className="on"><Users size={22} aria-hidden="true" /><span>Patients</span></Link>
          <Link to="/owner/staff"><UserCog size={22} aria-hidden="true" /><span>Staff</span></Link>
          <button type="button" onClick={() => document.querySelector('.op-shell .mobile-menu-toggle')?.click()}><MoreHorizontal size={22} aria-hidden="true" /><span>More</span></button>
        </nav>
      )}

      {profilePt && (
        <ProfileModal patient={profilePt} onClose={() => setProfilePt(null)} />
      )}
    </OwnerPageShell>
  )
}
