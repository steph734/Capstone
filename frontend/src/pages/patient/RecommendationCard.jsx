import { useEffect, useRef, useState } from 'react'
import { Calendar, MoreHorizontal, FileText, Users, Clock } from 'lucide-react'

const WITHIN = { '1w': 'Book within 1 week', '2w': 'Book within 2 weeks', '1m': 'Book within 1 month' }
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const sentAt = (d) => {
  const t = new Date(d); const same = t.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
  const time = t.toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })
  return same ? `Today, ${time}` : `${t.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })}, ${time}`
}

// The therapist's recommended next session, inside Home > Upcoming appointment.
export default function RecommendationCard({ rec, onBook, onSnooze, onDismiss }) {
  const [menu, setMenu] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!menu) return undefined
    const off = (e) => { if (!box.current?.contains(e.target)) setMenu(false) }
    const esc = (e) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [menu])
  const expired = rec.expiresAt && new Date(rec.expiresAt) < new Date()
  const within = WITHIN[rec.bookWithin]
  return (
    <div className="ph-rec" aria-label="Recommended by your therapist">
      <div className="ph-rec-top">
        <span className="ph-rec-chip">Recommended by your therapist</span>
        <span className="ph-rec-time">{sentAt(rec.createdAt)}</span>
        <div className="ph-rec-menu" ref={box}>
          <button type="button" className="ph-rec-more" aria-haspopup="menu" aria-expanded={menu} aria-label="More options" onClick={() => setMenu((v) => !v)}><MoreHorizontal size={18} aria-hidden="true" /></button>
          {menu && <div className="ph-rec-pop" role="menu"><button type="button" role="menuitem" onClick={() => { setMenu(false); onDismiss(rec) }}>Dismiss this recommendation</button></div>}
        </div>
      </div>
      <div className="ph-rec-who">
        <span className="ph-rec-av" aria-hidden="true">{initials(rec.therapistName)}</span>
        <div><h3>Another {rec.sessionType} session</h3><p>with {rec.therapistName}{rec.branchName ? ` · ${rec.branchName}` : ''}</p></div>
      </div>
      <ul className="ph-rec-facts">
        <li><FileText size={14} aria-hidden="true" /> {rec.serviceLabel}</li>
        <li><Users size={14} aria-hidden="true" /> {rec.sessionMode === 'Online' ? 'Online' : 'In-person'}</li>
        <li><Clock size={14} aria-hidden="true" /> {rec.durationMinutes} min</li>
        {within && <li><Calendar size={14} aria-hidden="true" /> {within}</li>}
      </ul>
      {rec.message && <blockquote className="ph-rec-quote">{rec.message}</blockquote>}
      {expired ? <p className="ph-rec-expired">This recommendation has expired. You can still book a session.</p> : null}
      <div className="ph-rec-actions">
        {expired
          ? <a className="pf-btn primary" href="/appointments"><Calendar size={16} aria-hidden="true" /> Book a session</a>
          : <button type="button" className="pf-btn primary" data-writes onClick={() => onBook(rec)}><Calendar size={16} aria-hidden="true" /> Book this session</button>}
        {!expired && <button type="button" className="pf-btn" onClick={() => onSnooze(rec)}>Remind me later</button>}
      </div>
    </div>
  )
}
