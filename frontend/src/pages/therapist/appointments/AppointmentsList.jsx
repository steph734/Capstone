import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, Plus, Filter, Eye, MoreVertical, CalendarClock, CheckCircle2, MessageSquare, Archive, ArchiveRestore, CalendarX2, RefreshCw, Send, Undo2, Check, Minus, Trash2, Star } from 'lucide-react'
import { Avatar, StatusPill, Skeleton } from './ui'
import { DateInput } from '../patients/ui'
import { fmt12, longDate, shortDay, weekday3, dayNum, month3 } from './format'

const CHIPS = ['All', 'Confirmed', 'Reschedule Requested', 'Completed', 'Cancelled']
const chipLabel = (c) => (c === 'Reschedule Requested' ? 'Reschedule requested' : c)

/* ───────── the single "More" menu on a row ───────── */
let openMenuClose = null // only one menu open at a time

function RowMoreMenu({ appt, onAction }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const btn = useRef(null)
  const menu = useRef(null)
  const close = (refocus = false) => { setOpen(false); if (refocus) btn.current?.focus() }

  const items = [
    appt.can.complete && { key: 'complete', label: 'Mark as completed', Icon: CheckCircle2 },
    appt.can.resendReschedule && { key: 'resendReschedule', label: 'Resend email', Icon: Send },
    appt.can.newReschedule && { key: 'reschedule', label: 'Send a new request', Icon: CalendarClock, tone: 'amber' },
    appt.can.cancelReschedule && { key: 'cancelReschedule', label: 'Cancel request', Icon: Undo2 },
    appt.can.message && { key: 'message', label: 'Message guardian', Icon: MessageSquare },
    appt.can.recommend && { key: 'recommend', label: 'Recommend another session', Icon: Star },
    appt.can.reschedule && { key: 'reschedule', label: 'Reschedule appointment', Icon: RefreshCw, tone: 'amber' },
    appt.can.cancelExpired && { key: 'cancelExpired', label: 'Cancel appointment', Icon: CalendarX2, tone: 'amber', divider: true },
    appt.can.archive && { key: 'archive', label: 'Archive appointment', Icon: Archive, tone: 'amber', divider: true },
    appt.can.restore && { key: 'restore', label: 'Restore', Icon: ArchiveRestore, divider: true },
    appt.can.restore && { key: 'deleteForever', label: 'Delete permanently', Icon: Trash2, tone: 'red' },
  ].filter(Boolean)

  useLayoutEffect(() => { // below the button, or above it when there is no room
    if (!open || !btn.current || !menu.current) return
    const r = btn.current.getBoundingClientRect()
    const h = menu.current.offsetHeight; const w = menu.current.offsetWidth
    const up = window.innerHeight - r.bottom < h + 12 && r.top > h + 12
    setPos({ top: up ? r.top - h - 6 : r.bottom + 6, left: Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8) })
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    openMenuClose?.()
    openMenuClose = () => setOpen(false)
    const out = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) close() }
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(true) }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const els = [...menu.current.querySelectorAll('[role="menuitem"]')]; const i = els.indexOf(document.activeElement)
        els[(i + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus()
      }
    }
    const scroll = () => close()
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', scroll)
    menu.current?.querySelector('[role="menuitem"]')?.focus()
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', scroll); if (openMenuClose) openMenuClose = null }
  }, [open])

  if (!items.length) return null
  return (
    <>
      <button ref={btn} type="button" className="ap-btn light sm" aria-haspopup="menu" aria-expanded={open} aria-label={`More actions for ${appt.patientName}`} onClick={() => { setPos(null); setOpen((o) => !o) }}>
        <MoreVertical size={15} aria-hidden="true" /> More
      </button>
      {open && createPortal(
        <div ref={menu} className="ap-menu" role="menu" aria-label={`More actions for ${appt.patientName}`} style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}>
          {items.map(({ key, label, Icon, tone, divider }) => (
            <div key={key} role="none">
              {divider && <hr />}
              <button type="button" role="menuitem" className={tone || ''} onClick={() => { close(); onAction(key, appt) }}><Icon size={16} aria-hidden="true" /> {label}</button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

const apptLabel = (a) => `${longDate(a.date).replace(/, \d{4}$/, '')}, ${fmt12(a.start)}`

function Row({ appt, onView, onAction, waiting }) {
  return (
    <li className="ap-row">
      <span className="ap-row-time">{fmt12(appt.start)}</span>
      <Avatar id={appt.patientId || appt.id} name={appt.patientName} size={38} />
      <span className="ap-row-who"><strong>{appt.patientName}</strong><em>{appt.service} session · {appt.minutes} min{appt.archivedAt ? ` · Archived ${shortDay(appt.archivedAt).replace(/^\w+, /, '')}` : ''}</em>{appt.reassignedFrom && <small className="ap-reassigned">New · reassigned from {appt.reassignedFrom}</small>}{appt.rescheduleState && <small className="ap-waiting">{appt.rescheduleState === 'expired' ? 'No new time was picked. Send a new request or cancel.' : 'Waiting for the guardian to pick a new time'}</small>}</span>
      <StatusPill status={appt.status} />
      {waiting && <span className="ap-pill grey" title="Saved on this device, not yet sent">Waiting to sync</span>}
      <span className="ap-row-btns">
        <button type="button" className="ap-btn light sm" onClick={() => onView(appt)}><Eye size={15} aria-hidden="true" /> View</button>
        <RowMoreMenu appt={appt} onAction={onAction} />
      </span>
    </li>
  )
}

export default function AppointmentsList({ sel, onToggle, onTogglePage, onClearSel, onSelectAll, onBulk, today, state, list, from, to, onFrom, onTo, onTab, onStatus, onSearch, search, onMore, onNew, onView, onAction, onRetry, waiting }) {
  const { tab, status } = state
  const selecting = tab === 'archived'
  const shownItems = list?.items || []
  const pageAll = shownItems.length > 0 && shownItems.every((a) => sel.has(a.id))
  const groups = []
  for (const a of list?.items || []) {
    if (selecting) { groups.push({ date: a.date, past: a.past, rows: [a] }); continue }
     const g = groups[groups.length - 1]; if (g && g.date === a.date) g.rows.push(a); else groups.push({ date: a.date, past: a.past, rows: [a] }) }
  const firstPastAt = groups.findIndex((g) => g.past)
  const filtered = Boolean(search || from || to || status !== 'All')

  return (
    <section className="ap-all" aria-label="All appointments">
      <div className="ap-all-head"><h2>All appointments</h2><p>{longDate(today)}</p></div>
      <div className="ap-toolbar">
        <div className="ap-seg" role="group" aria-label="Show">
          {['active', 'archived'].map((t) => <button key={t} type="button" aria-pressed={tab === t} className={tab === t ? 'on' : ''} onClick={() => onTab(t)}>{t === 'active' ? 'Active' : 'Archived'}</button>)}
        </div>
        <label className="ap-search"><Search size={16} aria-hidden="true" /><span className="ap-sr">Search patient</span><input type="search" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search patient..." /></label>
        <button type="button" className="ap-btn primary ap-new" onClick={onNew}><Plus size={16} aria-hidden="true" /> New appointment</button>
      </div>
      <div className="ap-chips" role="group" aria-label="Status"><span className="ap-chips-label"><Filter size={13} aria-hidden="true" /> STATUS</span>
        {CHIPS.map((c) => <button key={c} type="button" aria-pressed={status === c} className={status === c ? 'on' : ''} onClick={() => onStatus(c)}>{chipLabel(c)}</button>)}
        <div className="ap-datef" role="group" aria-label="Filter by date">
          <label>From <DateInput className="ap-input" value={from} max={to || undefined} onChange={(e) => onFrom(e.target.value)} /></label>
          <label>To <DateInput className="ap-input" value={to} min={from || undefined} onChange={(e) => onTo(e.target.value)} /></label>
          {(from || to) && <button type="button" className="ap-link" onClick={() => { onFrom(''); onTo('') }}>Clear dates</button>}
        </div>
      </div>

      {list === null ? (
        <div className="ap-groups">{[0, 1, 2].map((i) => <Skeleton key={i} h={64} r={16} style={{ marginBottom: 12 }} />)}</div>
      ) : list.error ? (
        <p className="ap-inline-error" role="alert">{list.error} <button type="button" className="ap-link" onClick={onRetry}>Retry</button></p>
      ) : groups.length === 0 ? (
        <div className="ap-empty"><CalendarX2 size={30} aria-hidden="true" /><h3>{filtered ? 'No appointments match' : tab === 'archived' ? 'Nothing archived' : 'No appointments yet'}</h3><p>{filtered ? 'Try another search or status.' : tab === 'archived' ? 'Archived appointments show up here.' : 'New appointments appear here.'}</p></div>
      ) : (
        <div className="ap-groups" aria-busy={list.loading}>
          {selecting && (
            <div className={`ap-bulk${sel.size ? ' on' : ''}`}>
              <button type="button" role="checkbox" aria-checked={pageAll ? 'true' : sel.size ? 'mixed' : 'false'} aria-label="Select all appointments on this page" className={`ap-check${sel.size ? ' on' : ''}`} onClick={onTogglePage}>
                {pageAll ? <Check size={14} aria-hidden="true" /> : sel.size ? <Minus size={14} aria-hidden="true" /> : null}
              </button>
              {!sel.size ? (
                <>
                  <button type="button" className="ap-bulk-all" onClick={onTogglePage}>Select all</button>
                  <span className="ap-bulk-hint">Tick appointments to restore or delete them</span>
                </>
              ) : (
                <>
                  <span className="ap-bulk-count">{sel.size >= list.total ? `All ${sel.size} ${sel.size === 1 ? 'appointment' : 'appointments'} selected` : pageAll ? `All ${shownItems.length} on this page selected.` : `${sel.size} of ${shownItems.length} selected`}</span>
                  {sel.size >= list.total
                    ? <button type="button" className="ap-link" onClick={onClearSel}>Clear selection</button>
                    : pageAll && list.total > shownItems.length
                      ? <button type="button" className="ap-link" onClick={onSelectAll}>Select all {list.total} archived appointments</button>
                      : !pageAll && <button type="button" className="ap-link" onClick={onTogglePage}>Select all {shownItems.length}</button>}
                  <span className="ap-bulk-actions">
                    <button type="button" className="ap-btn light" onClick={() => onBulk('restore')}><ArchiveRestore size={16} aria-hidden="true" /> Restore</button>
                    <button type="button" className="ap-btn red-soft" onClick={() => onBulk('delete')}><Trash2 size={16} aria-hidden="true" /> Delete permanently</button>
                  </span>
                </>
              )}
              <span className="ap-sr" role="status" aria-live="polite">{sel.size ? `${sel.size} selected` : ''}</span>
            </div>
          )}
          {groups.map((g, i) => (
            <div key={selecting ? g.rows[0].id : g.date}>
              {i === firstPastAt && firstPastAt > 0 && !selecting && <p className="ap-past-label">Past</p>}
              <div className={`ap-group${selecting ? ' ap-pick' : ''}${selecting && sel.has(g.rows[0].id) ? ' picked' : ''}`}>
                {selecting && (
                  <button type="button" role="checkbox" aria-checked={sel.has(g.rows[0].id)} aria-label={`Select appointment ${apptLabel(g.rows[0])}`} className={`ap-check${sel.has(g.rows[0].id) ? ' on' : ''}`} onClick={(e) => onToggle(g.rows[0], e)}>
                    {sel.has(g.rows[0].id) && <Check size={14} aria-hidden="true" />}
                  </button>
                )}
                <div className="ap-date" aria-label={longDate(g.date)}><span>{weekday3(g.date)}</span><strong>{dayNum(g.date)}</strong><span>{month3(g.date)}</span></div>
                <ul className="ap-rows">{g.rows.map((a) => <Row key={a.id} appt={a} onView={onView} onAction={onAction} waiting={waiting?.has(a.id)} />)}</ul>
              </div>
            </div>
          ))}
          <div className="ap-more">
            {list.hasMore && <button type="button" className="ap-btn light" disabled={list.loading} onClick={onMore}>Show more</button>}
            <p>Showing {list.items.length} of {list.total} {list.total === 1 ? 'appointment' : 'appointments'}</p>
          </div>
        </div>
      )}
    </section>
  )
}
