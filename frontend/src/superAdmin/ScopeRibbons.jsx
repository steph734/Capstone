import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Eye, FlaskConical, Lock, Pencil, Wrench, X } from 'lucide-react'
import { authFetch } from '../utils/session'
import { notifyReadOnly } from '../downtime/api'
import useDialogA11y from '../components/payments/useDialogA11y'
import './superAdmin.css'

// Shown across the top of EVERY page while the Super Admin is inside a view (mockup 351):
//   orange  "Maintenance in progress ..." (only while maintenance is active)
//   green   "Viewing as {name} ({role}) · Read-only · mm:ss left · Reason: ..."   [Allow changes] [Exit view]
//   purple  "Sandbox · demo data ..." in place of the green one
// The server is the real guard (423 / 403); this only tells the Super Admin where they are.
const MANILA = { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }
const pad = (n) => String(n).padStart(2, '0')
const MINOR_PHRASE = 'I understand'
const ROLE_WORD = { Patient: 'Patient', Therapist: 'Therapist', Owner: 'Owner', Manager: 'Manager' }

export default function ScopeRibbons({ user, onExit }) {
  const scope = user.scope
  const [now, setNow] = useState(Date.now())
  const [maint, setMaint] = useState(null)
  const [noteOpen, setNoteOpen] = useState(true)
  const [askWrite, setAskWrite] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const end = Date.parse(scope.expiresAt)
  const left = Math.max(0, end - now)
  const readOnly = scope.kind === 'module' || (scope.kind === 'view_as' && scope.mode !== 'write')

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => {
    let alive = true
    const load = () => fetch('/api/maintenance/status').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setMaint(d) }).catch(() => {})
    load()
    const t = setInterval(load, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  // The 30 minutes are over: leave the view (the server already refuses the token).
  useEffect(() => { if (left === 0 && !leaving) { setLeaving(true); onExit() } }, [left, leaving, onExit])

  // Read-only: a click on a button marked data-writes (Book, Cancel, Play ...) is stopped here with a short notice.
  useEffect(() => {
    if (!readOnly) return undefined
    const stop = (e) => {
      const el = e.target?.closest?.('[data-writes]')
      if (!el) return
      e.preventDefault(); e.stopPropagation()
      notifyReadOnly('This is a read-only view. Turn on Allow changes to use this button.')
    }
    document.addEventListener('click', stop, true)
    return () => document.removeEventListener('click', stop, true)
  }, [readOnly])

  const showMaint = !!maint?.active
  useEffect(() => {
    const b = document.body.classList
    b.add('tp-scope-view')
    b.toggle('tp-scope-readonly', readOnly)
    b.toggle('tp-scope-two', showMaint)
    return () => { b.remove('tp-scope-view', 'tp-scope-readonly', 'tp-scope-two') }
  }, [readOnly, showMaint])

  const mins = Math.floor(left / 60000), secs = Math.floor((left % 60000) / 1000)
  const clock = `${pad(mins)}:${pad(secs)} left`
  const exit = () => { if (!leaving) { setLeaving(true); onExit() } }
  const sandbox = scope.kind === 'sandbox'

  let main
  if (scope.kind === 'view_as') main = <><Eye size={15} aria-hidden="true" /><span>Viewing as <b>{scope.subjectName}</b> ({ROLE_WORD[scope.subjectRole] || scope.subjectRole}) · {readOnly ? 'Read-only' : 'Can make changes'} · {clock}{scope.reason ? <> · Reason: {scope.reason}</> : null}</span></>
  else if (scope.kind === 'module') main = <><Eye size={15} aria-hidden="true" /><span><b>Owner module</b> · All branches · Live data, read-only · {clock}</span></>
  else main = <><FlaskConical size={15} aria-hidden="true" /><span><b>Sandbox · demo data</b> · {cap(scope.module)} module as {scope.subjectName} · Nothing real is changed · {clock}</span></>

  return createPortal(
    <>
      <div className="tp-ribbons" role="region" aria-label="Super Admin view">
        {showMaint && (
          <div className="tp-ribbon maint" role="status">
            <Wrench size={14} aria-hidden="true" />
            <span>Maintenance in progress. Users are locked out until {new Date(maint.end).toLocaleTimeString('en-US', MANILA)}. You can still use the app.</span>
          </div>
        )}
        <div className={`tp-ribbon ${sandbox ? 'sandbox' : 'view'}`}>
          <div className="tp-ribbon-text">{main}</div>
          <div className="tp-ribbon-actions">
            {scope.kind === 'view_as' && readOnly && <button type="button" className="tp-ribbon-btn ghost" onClick={() => setAskWrite(true)}><Pencil size={13} aria-hidden="true" /> Allow changes</button>}
            <button type="button" className="tp-ribbon-btn" onClick={exit} disabled={leaving}><X size={13} aria-hidden="true" /> Exit view</button>
          </div>
        </div>
      </div>
      {readOnly && noteOpen && (
        <aside className="tp-ro-note" aria-label="Read-only view">
          <button type="button" className="tp-ro-note-x" onClick={() => setNoteOpen(false)} aria-label="Hide this note"><X size={14} aria-hidden="true" /></button>
          <b><Lock size={13} aria-hidden="true" /> Read-only view</b>
          <p>{scope.kind === 'module' ? 'Live data. Buttons that change data are switched off. Use the sandbox to try changes.' : 'Buttons that change data (Book, Cancel, Play) are switched off. Turn on Allow changes to use them.'}</p>
        </aside>
      )}
      {askWrite && <AllowChanges scope={scope} onClose={() => setAskWrite(false)} />}
    </>,
    document.body,
  )
}

const cap = (s) => (s ? `${s[0].toUpperCase()}${s.slice(1)}` : '')

// "Allow changes": a second confirmation, and a typed one for a minor's account. Flagged in the audit log by the server.
function AllowChanges({ scope, onClose }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ok = !scope.minor || typed.trim() === MINOR_PHRASE
  const confirm = async () => {
    setBusy(true); setErr('')
    try {
      const r = await authFetch('/api/super-admin/view-as/mode', { method: 'POST', body: { mode: 'write', confirmWrite: true, minorConfirm: typed } })
      try {
        const cur = JSON.parse(localStorage.getItem('currentUser') || 'null')
        if (cur) localStorage.setItem('currentUser', JSON.stringify({ ...cur, scope: { ...cur.scope, ...r.scope } }))
      } catch { /* storage unavailable */ }
      window.location.reload()
    } catch (e) { setErr(e.message || 'Could not allow changes.'); setBusy(false) }
  }
  return (
    <div className="tp-dt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="sa-dialog" role="dialog" aria-modal="true" aria-labelledby="sa-aw-title" tabIndex={-1}>
        <h2 id="sa-aw-title">Allow changes as {scope.subjectName}?</h2>
        <p>Anything you save is written to {scope.subjectName}'s real account and flagged in the Audit Logs with your name and reason. Passwords, emails, phone numbers, payment checks and messages to this person stay blocked.</p>
        {scope.minor && (
          <>
            <p className="sa-note warn">This account includes health information of a minor. Type <b>{MINOR_PHRASE}</b> to continue.</p>
            <input className="sa-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={MINOR_PHRASE} aria-label={`Type ${MINOR_PHRASE} to continue`} />
          </>
        )}
        {err && <p className="sa-note bad" role="alert">{err}</p>}
        <div className="sa-dialog-actions">
          <button type="button" className="sa-btn" onClick={onClose}>Keep read-only</button>
          <button type="button" className="sa-btn warn" disabled={!ok || busy} onClick={confirm}><Pencil size={15} aria-hidden="true" /> Yes, allow changes</button>
        </div>
      </div>
    </div>
  )
}
