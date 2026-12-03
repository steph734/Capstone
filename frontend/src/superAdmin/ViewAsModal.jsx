import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Eye, Info, Search, ShieldCheck, X } from 'lucide-react'
import useDialogA11y from '../components/payments/useDialogA11y'
import { authFetch } from '../utils/session'
import './superAdmin.css'

// "View as a user" (mockup 350). The server re-checks everything: Super Admin only, never another Super Admin,
// reason of 10+ characters, write mode needs confirmWrite (and the typed phrase for a minor).
const ROLES = ['Patient', 'Therapist', 'Owner', 'Manager']
const MIN_REASON = 10
const MINOR_PHRASE = 'I understand'
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')

export default function ViewAsModal({ initialRole = 'Patient', onClose, onOpen }) {
  const ref = useDialogA11y({ onEscape: onClose })
  const [role, setRole] = useState(initialRole)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [pick, setPick] = useState(null)
  const [reason, setReason] = useState('')
  const [mode, setMode] = useState('readonly')
  const [confirmWrite, setConfirmWrite] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => { document.body.classList.add('tp-dt-lock'); return () => document.body.classList.remove('tp-dt-lock') }, [])
  useEffect(() => {
    let alive = true
    setLoading(true)
    const t = setTimeout(() => {
      authFetch('/api/super-admin/users', { query: { role, q: q.trim() } })
        .then((r) => { if (alive) setRows(r.users || []) })
        .catch((e) => { if (alive) setErr(e.message || 'Could not search.') })
        .finally(() => { if (alive) setLoading(false) })
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [role, q])
  useEffect(() => { setPick(null); setMode('readonly'); setConfirmWrite(false); setTyped('') }, [role])

  const reasonOk = reason.trim().length >= MIN_REASON
  const writeOk = mode === 'readonly' || (confirmWrite && (!pick?.minor || typed.trim() === MINOR_PHRASE))
  const canOpen = !!pick && reasonOk && writeOk && !busy

  const open = async () => {
    if (!canOpen) return
    setBusy(true); setErr('')
    try {
      await onOpen(() => authFetch('/api/super-admin/view-as', { method: 'POST', body: { userId: pick.id, reason: reason.trim(), mode, confirmWrite: mode === 'write' ? confirmWrite : false, minorConfirm: typed } }))
    } catch (e) { setErr(e.message || 'Could not open that account.'); setBusy(false) }
  }

  return createPortal(
    <div className="tp-dt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="va-modal" role="dialog" aria-modal="true" aria-labelledby="va-title" tabIndex={-1}>
        <header className="va-head">
          <div><h2 id="va-title">View as a user</h2><p>Open a real account without its password</p></div>
          <button type="button" className="va-x" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </header>

        <div className="va-body">
          <div className="va-tabs" role="tablist" aria-label="Role">
            {ROLES.map((r) => <button key={r} type="button" role="tab" aria-selected={role === r} className={`va-tab${role === r ? ' on' : ''}`} onClick={() => setRole(r)}>{r}</button>)}
          </div>
          <div className="va-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" aria-label="Search by name or email" autoComplete="off" />
          </div>
          <ul className="va-list" aria-label="People" aria-busy={loading}>
            {!loading && rows.length === 0 && <li className="va-empty">No {role.toLowerCase()} accounts match.</li>}
            {rows.map((u) => (
              <li key={u.id}>
                <button type="button" className={`va-person${pick?.id === u.id ? ' on' : ''}`} onClick={() => setPick(u)} aria-pressed={pick?.id === u.id}>
                  <span className="va-avatar" aria-hidden="true">{initials(u.name)}</span>
                  <span className="va-who"><b>{u.name}</b><small>{u.role}{u.branch ? ` · ${u.branch}` : ''}{u.minor ? ' · Minor' : ''}</small></span>
                  {pick?.id === u.id && <Check size={18} aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>

          <label className="va-label" htmlFor="va-reason">Reason (required)</label>
          <textarea id="va-reason" className="va-input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: check why the booking card shows the wrong status" />
          <small className={`va-count${reason.trim() && !reasonOk ? ' warn' : ''}`}>{reasonOk ? 'Saved with this session in the Audit Logs.' : `At least ${MIN_REASON} characters (${reason.trim().length}/${MIN_REASON}).`}</small>

          <span className="va-label" id="va-access">Access</span>
          <div className="va-access" role="radiogroup" aria-labelledby="va-access">
            <label className={`va-radio${mode === 'readonly' ? ' on' : ''}`}>
              <input type="radio" name="va-mode" checked={mode === 'readonly'} onChange={() => setMode('readonly')} />
              <span><b>Read-only</b><small>Look around, nothing can be changed.{role === 'Patient' ? ' Recommended.' : ''}</small></span>
            </label>
            <label className={`va-radio${mode === 'write' ? ' on' : ''}`}>
              <input type="radio" name="va-mode" checked={mode === 'write'} onChange={() => setMode('write')} />
              <span><b>Can make changes</b><small>Needs a second confirmation and is flagged in the audit log.</small></span>
            </label>
          </div>
          {mode === 'write' && (
            <div className="va-confirm">
              <label className="va-check"><input type="checkbox" checked={confirmWrite} onChange={(e) => setConfirmWrite(e.target.checked)} /> I need to change data in {pick ? `${pick.name}'s` : 'this'} real account</label>
              {pick?.minor && (
                <>
                  <p>This is a minor's account. Type <b>{MINOR_PHRASE}</b> to allow changes.</p>
                  <input className="va-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={MINOR_PHRASE} aria-label={`Type ${MINOR_PHRASE}`} />
                </>
              )}
            </div>
          )}

          {role === 'Patient' && <p className="sa-note warn"><Info size={15} aria-hidden="true" /> Patient accounts include health information of minors. Open only what you need. This session ends in 30 minutes and cannot change passwords or emails.</p>}
          {role !== 'Patient' && <p className="sa-note warn"><Info size={15} aria-hidden="true" /> This session ends in 30 minutes and cannot change passwords, emails or payments, or message anyone.</p>}
          {err && <p className="sa-note bad" role="alert">{err}</p>}
        </div>

        <footer className="va-foot">
          <small><ShieldCheck size={14} aria-hidden="true" /> Logged in Audit Logs with your name and reason.</small>
          <div>
            <button type="button" className="sa-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="sa-btn primary" disabled={!canOpen} onClick={open}><Eye size={16} aria-hidden="true" /> {pick ? `Open as ${pick.name}` : 'Open'}</button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
