import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Bell, CalendarDays, Clock, Info } from 'lucide-react'
import { authFetch } from '../utils/session'
import './NotificationBell.css'

// In-app notifications for the signed-in user (GET/POST /api/notifications, scoped to their own email). Polls every
// 45 seconds and when the tab regains focus. Unread items stay orange until opened or "Mark all as read".
// A newly assigned appointment also shows a toast. On phones the list is a full screen with a back button.
const POLL_MS = 45000
const ICON = { appointment_assigned: CalendarDays, appointment_reassigned_note: Info }

function timeAgo(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} h ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' })
}

export default function NotificationBell({ email }) {
  const navigate = useNavigate()
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)
  const [toast, setToast] = useState(null) // a freshly assigned appointment
  const wrapRef = useRef(null)
  const known = useRef(null) // ids seen so far; null until the first load

  const load = useCallback(() => {
    if (!email) return
    authFetch('/api/notifications', { query: { email } })
      .then((b) => {
        const list = b.notifications || []
        if (known.current) {
          const fresh = list.find((n) => n.type === 'appointment_assigned' && !n.read && !known.current.has(n.id))
          if (fresh) setToast(fresh)
        }
        known.current = new Set(list.map((n) => n.id))
        setItems(list); setUnread(b.unread || 0)
      })
      .catch(() => {})
  }, [email])

  useEffect(() => {
    load()
    const timer = setInterval(load, POLL_MS)
    window.addEventListener('focus', load)
    window.addEventListener('support:changed', load)
    return () => { clearInterval(timer); window.removeEventListener('focus', load); window.removeEventListener('support:changed', load) }
  }, [load])

  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 8000); return () => clearTimeout(t) }, [toast])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  // ids omitted = mark everything as read
  const markRead = (ids) => {
    setItems((list) => list.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)))
    setUnread((u) => (ids ? Math.max(0, u - items.filter((n) => ids.includes(n.id) && !n.read).length) : 0))
    authFetch('/api/notifications', { method: 'POST', body: { email, ...(ids ? { ids } : {}) } }).catch(() => load())
  }
  const openItem = (n) => {
    if (!n.read) markRead([n.id])
    setOpen(false); setToast(null)
    if (n.link) navigate(n.link)
  }

  if (!email) return null
  return (
    <div ref={wrapRef} className="nb">
      <button type="button" className="nb-bell" onClick={() => setOpen((o) => !o)} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-haspopup="dialog" aria-expanded={open}>
        <Bell size={19} aria-hidden="true" />
        {unread > 0 && <span className="nb-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="nb-panel" role="dialog" aria-label="Notifications">
          <div className="nb-back"><button type="button" onClick={() => setOpen(false)} aria-label="Back"><ArrowLeft size={19} aria-hidden="true" /></button><strong>Notifications</strong></div>
          <div className="nb-head">
            <strong>Notifications</strong>
            <button type="button" onClick={() => markRead()} disabled={!unread}>Mark all as read</button>
          </div>
          {items.length === 0 ? (
            <p className="nb-empty">You&apos;re all caught up.</p>
          ) : (
            <ul className="nb-list">
              {items.map((n) => {
                const Icon = ICON[n.type] || Clock
                return (
                  <li key={n.id} className={n.read ? '' : 'unread'}>
                    <button type="button" className="nb-item" onClick={() => openItem(n)}>
                      <span className="nb-icon" aria-hidden="true"><Icon size={17} /></span>
                      <span className="nb-text">
                        <span className="nb-top"><b>{n.title}</b><small>{timeAgo(n.createdAt)}</small></span>
                        <span className="nb-body">{n.body}</span>
                        {!n.read && <span className="nb-sr">Unread</span>}
                      </span>
                    </button>
                    {n.type === 'appointment_assigned' && <button type="button" className="nb-view" onClick={() => openItem(n)}>View appointment</button>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      {toast && createPortal(
        <button type="button" className="nb-toast" role="status" onClick={() => openItem(toast)}>
          <span aria-hidden="true"><CalendarDays size={18} /></span>
          <span><b>New appointment assigned</b><small>{toast.data ? `${toast.data.patient} · ${toast.data.date} · ${toast.data.time}` : toast.body}</small></span>
        </button>,
        document.body,
      )}
    </div>
  )
}
