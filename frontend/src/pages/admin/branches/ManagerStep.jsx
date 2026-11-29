import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Info, Search, TriangleAlert, UserPlus } from 'lucide-react'
import { authFetch } from '../../../utils/session'
import { initials, isEmail } from './branchConstants'

const api = (action, query = '') => `/api/branch-managers?action=${action}${query}`
const post = (action, body) => authFetch(api(action), { method: 'POST', body })
export const daysLeft = (until) => Math.max(0, Math.ceil((new Date(until).getTime() - Date.now()) / 86400000))

const PILL = { current: ['Current', 'blue'], available: ['Available', 'green'], busy: ['', 'gray'], owner: ['Owner', 'gray'] }

// Step 2 on every branch except the main one: pick an existing Manager, or invite one by email.
// value: { mode: 'existing' | 'invite', userId, email }
export default function ManagerStep({ branch, value, onChange, error, onChanged }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [check, setCheck] = useState(null) // { email, valid, available }
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const box = useRef(null)

  const load = useCallback(() => {
    authFetch(api('branchManagerCandidates', branch ? `&branchId=${branch.id}` : '')).then((d) => setList(d.candidates)).catch((e) => { setList([]); setNote(e.message) })
  }, [branch])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    const email = value.email.trim().toLowerCase()
    if (value.mode !== 'invite' || !isEmail(email)) { setCheck(null); return undefined }
    let live = true
    const t = setTimeout(() => {
      authFetch(api('checkManagerEmail', `&email=${encodeURIComponent(email)}`)).then((d) => { if (live) setCheck({ email, ...d }) }).catch(() => {})
    }, 350)
    return () => { live = false; clearTimeout(t) }
  }, [value.mode, value.email])

  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const set = (patch) => onChange({ ...value, ...patch })
  const picked = list?.find((c) => c.id === value.userId)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (list || []).filter((c) => !needle || `${c.name} ${c.email}`.toLowerCase().includes(needle))
  }, [list, q])
  const invite = branch?.managerInvite
  const name = branch?.name || 'this branch'
  const replacing = branch?.manager && value.mode === 'existing' && value.userId && value.userId !== branch.manager.id

  const run = async (action, done) => {
    setBusy(true); setNote('')
    try { const out = await post(action, { branchId: branch.id }); setNote(out.notice || done); setConfirmRemove(false); onChanged?.() } catch (e) { setNote(e.message) } finally { setBusy(false) }
  }

  return (
    <>
      <p className="br-eyebrow">Branch manager</p>
      <div className="br-seg wide" role="radiogroup" aria-label="How to choose the manager">
        <button type="button" role="radio" aria-checked={value.mode === 'existing'} className={value.mode === 'existing' ? 'on' : ''} onClick={() => set({ mode: 'existing' })}>Existing manager</button>
        <button type="button" role="radio" aria-checked={value.mode === 'invite'} className={value.mode === 'invite' ? 'on' : ''} onClick={() => set({ mode: 'invite' })}>Invite by email</button>
      </div>

      {invite && (
        <div className="brm-warn" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span><strong>{invite.expired ? 'Invite expired' : 'Manager invited'}</strong> {invite.email}{invite.expired ? '' : ` · expires in ${daysLeft(invite.expiresAt)} days`}</span>
          <button type="button" className="br-btn btn-line sm" disabled={busy} onClick={() => run('resendManagerInvite', 'A new link was sent. The old one no longer works.')}>Resend</button>
          <button type="button" className="br-btn btn-line sm" disabled={busy} onClick={() => run('cancelManagerInvite', 'Invite cancelled.')}>Cancel invite</button>
        </div>
      )}

      {value.mode === 'existing' ? (
        <div className="br-field" ref={box}>
          <div className="br-field-head"><label htmlFor="brm-pick">Manager account</label></div>
          <button id="brm-pick" type="button" className="brm-pick" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <span>{picked ? `${picked.name} (${picked.email})` : list === null ? 'Loading managers…' : 'Choose a manager'}</span><ChevronDown size={16} aria-hidden="true" />
          </button>
          {open && (
            <div className="brm-drop" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}>
              <label className="brm-search"><Search size={15} aria-hidden="true" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search managers" /></label>
              <ul role="listbox" aria-label="Managers">
                {shown.map((c) => {
                  const off = c.state === 'busy' || c.state === 'owner'
                  const [label, tone] = PILL[c.state]
                  return (
                    <li key={c.id} role="option" aria-selected={c.id === value.userId}>
                      <button type="button" disabled={off} onClick={() => { set({ userId: c.id }); setOpen(false) }}>
                        <span className="br-avatar">{initials(c.name)}</span>
                        <span className="brm-who"><strong>{c.name}</strong><small>{c.email} · {c.state === 'owner' ? `Owner of ${c.branchName || 'the main branch'}` : c.state === 'available' ? 'no branch yet' : `manages ${c.branchName || name}`}</small></span>
                        <em className={`br-pill ${tone}`}>{c.state === 'busy' ? `Manager of ${c.branchName}` : label}</em>
                      </button>
                    </li>
                  )
                })}
                {list && !shown.length && <li className="brm-none">No manager accounts found. Invite one by email.</li>}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="br-field">
            <div className="br-field-head"><label htmlFor="brm-email">Manager email</label></div>
            <div className="br-input"><UserPlus size={16} aria-hidden="true" /><input id="brm-email" type="email" value={value.email} onChange={(e) => set({ email: e.target.value })} placeholder="manager@example.com" /></div>
          </div>
          <p className="brm-checks" aria-live="polite">
            <span className={isEmail(value.email) ? 'ok' : ''}>{isEmail(value.email) ? <Check size={13} aria-hidden="true" /> : '○'} {isEmail(value.email) ? 'Email format is valid' : 'Enter a valid email'}</span>
            {check && <span className={check.available ? 'ok' : 'bad'}>{check.available ? <Check size={13} aria-hidden="true" /> : <TriangleAlert size={13} aria-hidden="true" />} {check.available ? 'Not used by another account' : 'Used by another account'}</span>}
          </p>
          <div className="brm-next">
            <p className="br-eyebrow">What happens next</p>
            <ol>
              <li>They get an email to set their password. The link works for 7 days.</li>
              <li>Their account is created with the Manager role for {name} only.</li>
              <li>The branch stays Draft until they accept, then it can go Active.</li>
            </ol>
          </div>
          {branch?.manager && <p className="brm-warn"><TriangleAlert size={16} aria-hidden="true" /><span>Remove {branch.manager.name} before inviting someone else.</span></p>}
        </>
      )}

      {replacing && <p className="brm-warn" role="status"><TriangleAlert size={16} aria-hidden="true" /><span>{branch.manager.name} will lose access to {name} right away.</span></p>}
      {branch?.manager && (
        confirmRemove ? (
          <div className="brm-warn" role="alertdialog" aria-label="Remove manager">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{branch.manager.name} will lose access to {name} right away{branch.status === 'Active' ? ', and the branch moves to Draft' : ''}.</span>
            <button type="button" className="br-btn btn-line sm" onClick={() => setConfirmRemove(false)} disabled={busy}>Keep</button>
            <button type="button" className="br-btn danger sm" onClick={() => run('removeBranchManager', 'Manager removed.')} disabled={busy}>Remove</button>
          </div>
        ) : <button type="button" className="br-link" onClick={() => setConfirmRemove(true)}>Remove current manager</button>
      )}
      {error && <p className="br-error" role="alert">{error}</p>}
      {note && <p className="br-note" role="status"><Info size={16} aria-hidden="true" /> {note}</p>}
      <p className="br-note"><Info size={16} aria-hidden="true" /> A manager runs this branch only: its therapists, patients, appointments and payments. A manager can only be assigned to one branch. The Owner keeps access to every branch.</p>
    </>
  )
}
