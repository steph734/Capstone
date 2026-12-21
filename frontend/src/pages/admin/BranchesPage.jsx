import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Mail, Archive, ArchiveRestore, Building2, CircleCheck, Clock, ChevronDown, ClipboardCheck, Eye, EllipsisVertical,
  LayoutGrid, List, Map as MapIcon, MapPin, Pencil, Phone, Plus, Receipt, Search, Stethoscope, Trash2, TriangleAlert, X, Info,
} from 'lucide-react'
import AdminPageShell from './AdminPageShell'
import { adminMenuItems } from './adminSidebarConfig'
import AddBranchModal from './branches/AddBranchModal'
import { daysLeft } from './branches/ManagerStep'
import { DAYS, STATUS_META, initials } from './branches/branchConstants'
import { authFetch } from '../../utils/session'
import './branches/Branches.css'

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'manager', label: 'Needs a manager' },
  { key: 'review', label: 'Under review' },
  { key: 'archived', label: 'Archived' },
]
const SORTS = [
  { key: 'therapists', label: 'Most therapists' },
  { key: 'newest', label: 'Newest' },
  { key: 'az', label: 'A–Z' },
]

const matchesTab = (b, tab) => {
  if (tab === 'archived') return b.status === 'Archived'
  if (b.status === 'Archived') return false
  if (tab === 'active') return b.status === 'Active'
  if (tab === 'review') return b.status === 'Under review'
  if (tab === 'manager') return Boolean(b.needsManager)
  return true
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '')

function StatusPill({ status }) {
  const tone = STATUS_META[status]?.tone || 'gray'
  const Icon = status === 'Active' ? CircleCheck : status === 'Under review' ? Clock : null
  return <span className={`br-pill ${tone}`}>{Icon && <Icon size={13} aria-hidden="true" />}{status}</span>
}

function Capacity({ b }) {
  if (!b.capacity) return <p className="br-cap-none">No capacity set</p>
  const pct = Math.min(100, Math.round((b.therapists / b.capacity) * 100))
  return (
    <div className="br-cap">
      <div className="br-cap-text"><span>{b.therapists} of {b.capacity} therapist slots</span><strong>{pct}%</strong></div>
      <div className={`br-cap-bar${pct >= 100 ? ' full' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

// Who runs the branch: the Owner (main branch), the Manager, a pending invite, or nobody yet.
function Person({ b, onAssign, onResend }) {
  const person = b.isMain ? b.owner : b.manager
  if (person) {
    return (
      <div className="br-owner">
        <span className="br-avatar">{initials(person.name || person.email)}</span>
        <div><small className="brm-role">{b.isMain ? 'Owner' : 'Branch manager'}</small><strong>{person.name || person.email}</strong><small>{person.email}</small>{b.secretary && <small className="brm-role">Secretary: {b.secretary.name}</small>}</div>
      </div>
    )
  }
  if (b.isMain) return <div className="brm-warn" role="status"><TriangleAlert size={16} aria-hidden="true" /><span><strong>No owner assigned</strong></span>{b.status !== 'Archived' && <button type="button" className="br-btn btn-line sm" onClick={() => onAssign?.(b)}>Assign owner</button>}</div>
  if (b.status === 'Archived') return <div className="br-owner none"><span className="br-avatar">?</span><div><strong>No manager</strong></div></div>
  if (b.managerInvite) {
    return (
      <div className="brm-warn" role="status">
        <Mail size={16} aria-hidden="true" />
        <span><strong>{b.managerInvite.expired ? 'Invite expired' : 'Manager invited'}</strong> {b.managerInvite.email}{!b.managerInvite.expired && <small>Invite expires in {daysLeft(b.managerInvite.expiresAt)} days</small>}</span>
        <button type="button" className="br-btn btn-line sm" onClick={() => onResend?.(b)}>Resend</button>
      </div>
    )
  }
  return (
    <div className="brm-warn" role="status">
      <TriangleAlert size={16} aria-hidden="true" />
      <span><strong>No manager assigned</strong><small>Needed before this branch can go Active</small></span>
      <button type="button" className="br-btn btn-line sm" onClick={() => onAssign?.(b)}>Assign manager</button>
    </div>
  )
}

export function BranchCard({ b, menuOpen, onMenu, onView, onEdit, onArchive, onRestore, onDelete, onReview, onResend }) {
  const review = b.status === 'Under review'
  const archived = b.status === 'Archived'
  const tone = STATUS_META[b.status]?.tone || 'gray'
  return (
    <article className={`br-card ${tone}`}>
      <div className="br-cover">
        <StatusPill status={b.status} />
        {b.isMain && <span className="brm-main">★ Main branch</span>}
        <div className="br-menu-wrap">
          <button type="button" className="br-icon-btn" aria-label={`Actions for ${b.name}`} aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={(e) => { e.stopPropagation(); onMenu(menuOpen ? null : b.id) }}>
            <EllipsisVertical size={17} />
          </button>
          {menuOpen && (
            <div className="br-menu" role="menu" onClick={(e) => e.stopPropagation()}>
              {!archived && <button type="button" role="menuitem" onClick={() => onEdit(b)}><Pencil size={15} /> Edit</button>}
              {archived
                ? <button type="button" role="menuitem" onClick={() => onRestore(b)}><ArchiveRestore size={15} /> Restore</button>
                : <button type="button" role="menuitem" className="danger" onClick={() => onArchive(b)}><Archive size={15} /> Archive</button>}
              {archived && !b.isMain && <button type="button" role="menuitem" className="danger" onClick={() => onDelete(b)}><Trash2 size={15} /> Delete permanently</button>}
            </div>
          )}
        </div>
      </div>
      <span className="br-tile floating"><Building2 size={22} aria-hidden="true" /></span>
      <div className="br-card-body">
        <h3>{b.name}</h3>
        <p className="br-line"><MapPin size={14} aria-hidden="true" /> {b.address || 'No address yet'}</p>
        <p className="br-line"><Phone size={14} aria-hidden="true" /> {b.phone || 'No contact number'}</p>
        {b.tin ? (
          <p className="br-line br-tin"><Receipt size={14} aria-hidden="true" /> <span>TIN {b.tin}</span></p>
        ) : !archived && (
          <div className="br-tin-missing" role="status">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>No TIN yet</span>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => onEdit(b, 'billing')} aria-label={'Add a TIN for ' + b.name}>Add TIN</button>
          </div>
        )}

        <div className="br-metrics">
          <div><strong>{b.therapists}</strong><span>therapists</span></div>
          <div><strong>{b.patients || '—'}</strong><span>patients</span></div>
          <div><strong>{b.sessionsThisMonth || '—'}</strong><span>sessions / mo</span></div>
        </div>

        {review ? (
          <div className="br-callout" role="status">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{b.missing.length ? `Missing: ${b.missing.join(', ')}. Review the application before activating.` : 'All requirements are in. Ready for your review.'}</span>
          </div>
        ) : b.status === 'Declined' ? (
          <div className="br-callout red" role="status"><X size={16} aria-hidden="true" /><span>Declined: {b.declineReason || 'no reason given'}</span></div>
        ) : b.status === 'Draft' ? (
          <div className="br-callout gray" role="status"><Info size={16} aria-hidden="true" /><span>Draft. Finish the details and submit it for review.</span></div>
        ) : null}
        {review ? (
          <p className="br-submitted">{b.submittedAt ? `Submitted ${fmtDate(b.submittedAt)}` : 'Submitted'}{b.missing.length ? ' · waiting for details' : ''}</p>
        ) : <Capacity b={b} />}
      </div>
      <div className="br-card-foot">
        <Person b={b} onAssign={(x) => onEdit(x, 'manager')} onResend={onResend} />
        <div className="br-actions">
          {review ? (
            <>
              <button type="button" className="br-btn primary" onClick={() => onReview(b)}><ClipboardCheck size={16} /> Review application</button>
              <button type="button" className="br-btn btn-line" onClick={() => onView(b)}><Eye size={16} /> View</button>
            </>
          ) : (
            <>
              <button type="button" className="br-btn primary" onClick={() => onView(b)}><Eye size={16} /> View branch</button>
              {archived
                ? <button type="button" className="br-btn btn-line" onClick={() => onRestore(b)}><ArchiveRestore size={16} /> Restore</button>
                : <button type="button" className="br-btn btn-line" onClick={() => onEdit(b)}><Pencil size={16} /> {b.status === 'Draft' ? 'Finish' : 'Edit'}</button>}
            </>
          )}
        </div>
        {archived && !b.isMain && (
          <button type="button" className="br-btn br-delete-btn" onClick={() => onDelete(b)} aria-label={`Delete ${b.name} permanently`}><Trash2 size={16} aria-hidden="true" /> Delete permanently</button>
        )}
      </div>
    </article>
  )
}

function BranchTable({ rows, onView, onEdit, onArchive, onRestore, onDelete, onReview }) {
  return (
    <div className="br-table-wrap">
      <table className="br-table">
        <thead>
          <tr><th>Branch</th><th>Status</th><th>Location</th><th>Owner / Manager</th><th>Therapists</th><th>Patients</th><th>Sessions / mo</th><th><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id}>
              <td data-label="Branch"><strong>{b.name}</strong><small>{b.phone}</small></td>
              <td data-label="Status"><StatusPill status={b.status} /></td>
              <td data-label="Location">{b.address || '—'}</td>
              <td data-label="Owner / Manager">{(b.isMain ? b.owner?.name : b.manager?.name) || (b.managerInvite ? `Invited: ${b.managerInvite.email}` : '—')}{b.isMain ? ' (Owner)' : ''}</td>
              <td data-label="Therapists">{b.therapists}{b.capacity ? ` / ${b.capacity}` : ''}</td>
              <td data-label="Patients">{b.patients || '—'}</td>
              <td data-label="Sessions / mo">{b.sessionsThisMonth || '—'}</td>
              <td className="br-row-actions">
                <button type="button" className="br-icon-btn" aria-label={`View ${b.name}`} title="View" onClick={() => onView(b)}><Eye size={16} /></button>
                {b.status === 'Under review' && <button type="button" className="br-icon-btn" aria-label={`Review ${b.name}`} title="Review application" onClick={() => onReview(b)}><ClipboardCheck size={16} /></button>}
                {b.status === 'Archived'
                  ? (
                    <>
                      <button type="button" className="br-icon-btn" aria-label={`Restore ${b.name}`} title="Restore" onClick={() => onRestore(b)}><ArchiveRestore size={16} /></button>
                      {!b.isMain && <button type="button" className="br-icon-btn danger" aria-label={`Delete ${b.name} permanently`} title="Delete permanently" onClick={() => onDelete(b)}><Trash2 size={16} /></button>}
                    </>
                  )
                  : (
                    <>
                      <button type="button" className="br-icon-btn" aria-label={`Edit ${b.name}`} title="Edit" onClick={() => onEdit(b)}><Pencil size={16} /></button>
                      <button type="button" className="br-icon-btn danger" aria-label={`Archive ${b.name}`} title="Archive" onClick={() => onArchive(b)}><Archive size={16} /></button>
                    </>
                  )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Small shared dialog shell: backdrop click and Esc close it.
function Dialog({ title, icon: Icon, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="br-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`br-modal small${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="br-modal-head">
          {Icon && <span className="br-tile dark"><Icon size={22} aria-hidden="true" /></span>}
          <div><h2>{title}</h2></div>
          <button type="button" className="br-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        {children}
      </div>
    </div>
  )
}

function ViewDialog({ b, onClose }) {
  return (
    <Dialog title={b.name} icon={Building2} onClose={onClose} wide>
      <div className="br-modal-body">
        <div className="br-detail-top"><StatusPill status={b.status} /></div>
        <dl className="br-detail">
          <div><dt>Address</dt><dd>{b.address || '—'}</dd></div>
          <div><dt>Contact</dt><dd>{b.phone || '—'}</dd></div>
          <div><dt>TIN</dt><dd>{b.tin || 'Not set'}</dd></div>
          {b.billingEmail && <div><dt>Billing email</dt><dd>{b.billingEmail}</dd></div>}
          <div><dt>Email</dt><dd>{b.email || '—'}</dd></div>
          <div><dt>{b.isMain ? 'Owner' : 'Manager'}</dt><dd>{(b.isMain ? b.owner : b.manager) ? `${(b.isMain ? b.owner : b.manager).name} (${(b.isMain ? b.owner : b.manager).email})` : b.managerInvite ? `${b.managerInvite.email} (invited)` : 'Not assigned'}</dd></div>
          <div><dt>Secretary</dt><dd>{b.secretary ? `${b.secretary.name} · ${b.paymentVerification === 'secretary_and_owner' ? 'Secretary and Owner verify payments' : 'Only the secretary verifies payments'}` : 'Not assigned (the Owner verifies payments)'}</dd></div>
          <div><dt>Therapists</dt><dd>{b.therapists}{b.capacity ? ` of ${b.capacity} slots` : ''}</dd></div>
          <div><dt>Patients</dt><dd>{b.patients}</dd></div>
          <div><dt>Sessions this month</dt><dd>{b.sessionsThisMonth}</dd></div>
          <div><dt>Services</dt><dd>{b.services.length ? b.services.join(', ') : '—'}</dd></div>
        </dl>
        <p className="br-eyebrow">Operating hours</p>
        {b.hours ? (
          <ul className="br-hours-view">
            {DAYS.map((d) => (
              <li key={d.key}><span>{d.label}</span><span>{b.hours[d.key]?.open ? `${b.hours[d.key].from} – ${b.hours[d.key].to}` : 'Closed'}</span></li>
            ))}
          </ul>
        ) : <p className="br-hint">No hours set.</p>}
        {b.declineReason && b.status === 'Declined' && <p className="br-callout red"><X size={16} /> Declined: {b.declineReason}</p>}
      </div>
      <footer className="br-modal-foot"><span className="br-spacer" /><button type="button" className="br-btn btn-line" onClick={onClose}>Close</button></footer>
    </Dialog>
  )
}

function ReviewDialog({ b, onClose, onDone, run }) {
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (body) => {
    setBusy(true); setError('')
    try { await run(b, body); onDone(body.action) } catch (err) { setError(err.fields?.reason || err.message); setBusy(false) }
  }
  return (
    <Dialog title="Review application" icon={ClipboardCheck} onClose={onClose}>
      <div className="br-modal-body">
        <p className="br-review-name">{b.name}</p>
        <p className="br-hint">{b.address || 'No address'}{b.submittedAt ? ` · Submitted ${fmtDate(b.submittedAt)}` : ''}</p>
        {b.missing.length ? (
          <div className="br-callout"><TriangleAlert size={16} /><span>Missing requirements: {b.missing.join(', ')}. Approving is blocked until these are filled in (use Edit).</span></div>
        ) : (
          <div className="br-callout ok"><CircleCheck size={16} /><span>All requirements are in place.</span></div>
        )}
        {declining && (
          <div className="br-field" style={{ marginTop: 14 }}>
            <div className="br-field-head"><label htmlFor="br-reason">Reason for declining</label></div>
            <textarea id="br-reason" className="br-textarea" rows={3} value={reason} maxLength={500} autoFocus onChange={(e) => { setReason(e.target.value); setError('') }} placeholder="Tell the applicant what needs to change." />
          </div>
        )}
        {error && <p className="br-form-error" role="alert">{error}</p>}
      </div>
      <footer className="br-modal-foot">
        <span className="br-spacer" />
        {declining ? (
          <>
            <button type="button" className="br-btn btn-line" onClick={() => { setDeclining(false); setError('') }} disabled={busy}>Back</button>
            <button type="button" className="br-btn danger" onClick={() => act({ action: 'decline', reason })} disabled={busy}>Decline application</button>
          </>
        ) : (
          <>
            <button type="button" className="br-btn btn-line" onClick={() => setDeclining(true)} disabled={busy}>Decline</button>
            <button type="button" className="br-btn primary" onClick={() => act({ action: 'approve' })} disabled={busy || b.missing.length > 0}>Approve and activate</button>
          </>
        )}
      </footer>
    </Dialog>
  )
}

function ArchiveDialog({ b, restore, onClose, run, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await run(b, { action: restore ? 'restore' : 'archive' }); onDone(restore ? 'restored' : 'archived') } catch (err) { setError(err.message); setBusy(false) }
  }
  return (
    <Dialog title={restore ? 'Restore branch?' : 'Archive branch?'} icon={restore ? ArchiveRestore : Archive} onClose={onClose}>
      <div className="br-modal-body">
        <p>{restore
          ? `${b.name} will return to the list with its previous status.`
          : `${b.name} will move to Archived. Its patient records and history are kept, and you can restore it later.`}</p>
        {error && <p className="br-form-error" role="alert">{error}</p>}
      </div>
      <footer className="br-modal-foot">
        <span className="br-spacer" />
        <button type="button" className="br-btn btn-line" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={`br-btn ${restore ? 'primary' : 'danger'}`} onClick={go} disabled={busy}>{restore ? 'Restore' : 'Archive'}</button>
      </footer>
    </Dialog>
  )
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// "Delete branch permanently?" The server decides whether it is allowed (GET ?check=delete) and checks again when deleting.
// A branch that still has therapists or appointment history cannot be deleted: that history cannot be rebuilt.
export function DeleteDialog({ b, onClose, onDone }) {
  const [check, setCheck] = useState(null) // { canDelete, reason, dependents } | { error }
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    authFetch(`/api/admin/branches/${b.id}`, { query: { check: 'delete' } }).then((d) => { if (alive) setCheck(d) }).catch((e) => { if (alive) setCheck({ error: e.message || 'Could not check this branch.' }) })
    return () => { alive = false }
  }, [b.id])

  const matches = typed.trim() === b.name
  const go = async () => {
    setBusy(true); setError('')
    try { await authFetch(`/api/admin/branches/${b.id}`, { method: 'DELETE', body: { confirmName: typed.trim() } }); onDone(b) } catch (err) {
      setError(err.message || 'Could not delete this branch.'); setBusy(false)
      if (err.code === 'BRANCH_NOT_DELETABLE') setCheck({ canDelete: false, reason: err.message, dependents: err.data?.dependents || check?.dependents || {} })
    }
  }
  const dep = check?.dependents || {}
  const linked = [
    dep.therapists > 0 && plural(dep.therapists, 'therapist'),
    dep.appointments > 0 && plural(dep.appointments, 'appointment'),
    dep.managers > 0 && plural(dep.managers, 'manager account'),
    dep.leaveRequests > 0 && plural(dep.leaveRequests, 'leave request'),
  ].filter(Boolean)

  return (
    <Dialog title="Delete branch permanently?" icon={Trash2} onClose={busy ? () => {} : onClose}>
      <div className="br-modal-body">
        {!check && <p>Checking what depends on {b.name}…</p>}
        {check?.error && <p className="br-form-error" role="alert">{check.error}</p>}
        {check && !check.error && !check.canDelete && (
          <div className="br-del-blocked" role="status">
            <TriangleAlert size={20} aria-hidden="true" />
            <div>
              <strong>{b.name} cannot be deleted yet</strong>
              <p>{check.reason}</p>
              {linked.length > 0 && <p className="br-del-linked">Still linked: <b>{linked.join(', ')}</b>.</p>}
              <p>Move the therapists to another branch or remove them first. You can keep the branch archived in the meantime: archived branches are hidden and keep their history.</p>
            </div>
          </div>
        )}
        {check?.canDelete && (
          <>
            <p><b>{b.name}</b> will be deleted for good. This cannot be undone and the branch cannot be restored. Nothing else is linked to it, and the deletion is recorded in the Audit Logs.</p>
            <div className="br-field">
              <div className="br-field-head"><label htmlFor="br-del-name">Type <b>{b.name}</b> to confirm</label></div>
              <div className="br-input"><input id="br-del-name" value={typed} onChange={(e) => { setTyped(e.target.value); setError('') }} autoComplete="off" autoFocus onKeyDown={(e) => { if (e.key === 'Enter' && matches && !busy) go() }} /></div>
            </div>
          </>
        )}
        {error && check?.canDelete !== false && <p className="br-form-error" role="alert">{error}</p>}
      </div>
      <footer className="br-modal-foot">
        <span className="br-spacer" />
        <button type="button" className="br-btn btn-line" onClick={onClose} disabled={busy}>{check && !check.canDelete ? 'Close' : 'Cancel'}</button>
        {(!check || check.canDelete) && <button type="button" className="br-btn br-delete-confirm" onClick={go} disabled={!check?.canDelete || !matches || busy}>{busy ? 'Deleting…' : 'Delete permanently'}</button>}
      </footer>
    </Dialog>
  )
}

export function DeletedDialog({ name, onClose }) {
  return (
    <Dialog title="Branch deleted" icon={CircleCheck} onClose={onClose}>
      <div className="br-modal-body br-del-done">
        <span className="br-del-check" aria-hidden="true"><CircleCheck size={34} /></span>
        <p><b>{name}</b> was permanently deleted. It was recorded in the Audit Logs.</p>
      </div>
      <footer className="br-modal-foot">
        <span className="br-spacer" />
        <button type="button" className="br-btn primary" onClick={onClose} autoFocus>Done</button>
      </footer>
    </Dialog>
  )
}

export default function BranchesPage({ user, onLogout }) {
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.key === params.get('status')) ? params.get('status') : 'all'
  const q = params.get('q') || ''
  const region = params.get('region') || ''
  const sort = SORTS.some((s) => s.key === params.get('sort')) ? params.get('sort') : 'therapists'
  const view = params.get('view') === 'list' ? 'list' : 'grid'

  const setParam = useCallback((key, value, fallback = '') => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (!value || value === fallback) next.delete(key)
      else next.set(key, value)
      return next
    }, { replace: true })
  }, [setParams])

  const [branches, setBranches] = useState([])
  const [therapistsThisMonth, setTherapistsThisMonth] = useState(0)
  const [owners, setOwners] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [toast, setToast] = useState('')
  const [menuId, setMenuId] = useState(null)
  const [dialog, setDialog] = useState(null) // { type: 'form'|'view'|'review'|'archive'|'restore', branch? }
  const toastTimer = useRef(null)

  const flash = useCallback((msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 3500)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const [list, ownerRes] = await Promise.all([
        authFetch('/api/admin/branches'),
        authFetch('/api/admin/branch-owners').catch(() => ({ owners: [] })),
      ])
      setBranches(list.branches)
      setTherapistsThisMonth(list.therapistsThisMonth || 0)
      setOwners(ownerRes.owners)
    } catch (err) {
      setLoadError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (menuId == null) return undefined
    const close = () => setMenuId(null)
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey) }
  }, [menuId])

  // Archive / restore / approve / decline all go through the same PATCH.
  const runAction = useCallback(async (b, body) => {
    const data = await authFetch(`/api/admin/branches/${b.id}`, { method: 'PATCH', body })
    setBranches((cur) => cur.map((x) => (x.id === b.id ? data.branch : x)))
  }, [])

  const live = useMemo(() => branches.filter((b) => b.status !== 'Archived'), [branches])
  const regions = useMemo(() => [...new Set(branches.map((b) => b.province).filter(Boolean))].sort(), [branches])
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, branches.filter((b) => matchesTab(b, t.key)).length])), [branches])
  const stats = useMemo(() => ({
    total: live.length,
    regions: new Set(live.map((b) => b.province).filter(Boolean)).size,
    active: live.filter((b) => b.status === 'Active').length,
    review: live.filter((b) => b.status === 'Under review').length,
    therapists: live.reduce((n, b) => n + b.therapists, 0),
  }), [live])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const rows = branches.filter((b) => {
      if (!matchesTab(b, tab)) return false
      if (region && b.province !== region) return false
      if (!needle) return true
      return [b.name, b.city, b.province, b.owner?.name, b.owner?.email, b.manager?.name, b.manager?.email].some((v) => v && v.toLowerCase().includes(needle))
    })
    const by = {
      therapists: (a, c) => c.therapists - a.therapists || a.name.localeCompare(c.name),
      newest: (a, c) => new Date(c.createdAt || 0) - new Date(a.createdAt || 0),
      az: (a, c) => a.name.localeCompare(c.name),
    }
    return rows.sort(by[sort])
  }, [branches, tab, region, q, sort])

  const open = (type, branch, section) => { setMenuId(null); setDialog({ type, branch, section }) }
  const close = useCallback(() => setDialog(null), [])

  const onResend = async (b) => {
    try { const out = await authFetch('/api/branch-managers?action=resendManagerInvite', { method: 'POST', body: { branchId: b.id } }); flash(out.emailSent ? 'A new invite link was sent.' : 'The new link was saved but the email could not be sent.'); load() } catch (err) { flash(err.message) }
  }
  // The Manager step changed something right away (remove, resend, cancel): read the branch again.
  const onManagerChanged = async () => {
    try {
      const list = await authFetch('/api/admin/branches')
      setBranches(list.branches)
      setDialog((d) => (d?.branch ? { ...d, branch: list.branches.find((x) => x.id === d.branch.id) || d.branch } : d))
    } catch (err) { flash(err.message) }
  }

  const onSaved = (saved, kind, warning) => {
    setBranches((cur) => (cur.some((x) => x.id === saved.id) ? cur.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...cur]))
    setDialog(null)
    flash(warning || (kind === 'draft' ? 'Draft saved.' : kind === 'updated' ? 'Branch updated.' : 'Branch created.'))
    load()
  }
  const onDeleted = (b) => {
    setBranches((cur) => cur.filter((x) => x.id !== b.id))
    setDialog({ type: 'deleted', branch: b })
    load()
  }
  const onActionDone = (kind) => {
    setDialog(null)
    flash({ archived: 'Branch archived.', restored: 'Branch restored.', approve: 'Branch approved and now Active.', decline: 'Application declined.' }[kind] || 'Done.')
    load()
  }

  const handlers = {
    onView: (b) => open('view', b),
    onEdit: (b, section) => open('form', b, section),
    onArchive: (b) => open('archive', b),
    onRestore: (b) => open('restore', b),
    onDelete: (b) => open('delete', b),
    onReview: (b) => open('review', b),
    onResend,
  }

  return (
    <AdminPageShell user={user} onLogout={onLogout} title="Branches" subtitle="The main branch has an Owner. Every other branch has its own Manager." icon="" menuItems={adminMenuItems}>
      <div className="br-page">
        <div className="br-toprow">
          <button type="button" className="br-btn primary" onClick={() => open('form', null)}><Plus size={17} /> Add branch</button>
        </div>

        <section className="br-stats" aria-label="Branch summary">
          <div className="br-stat">
            <span className="br-tile blue"><Building2 size={22} aria-hidden="true" /></span>
            <div><strong>{stats.total}</strong><span>Total branches</span><em>Across {stats.regions} region{stats.regions === 1 ? '' : 's'}</em></div>
          </div>
          <div className="br-stat">
            <span className="br-tile green"><CircleCheck size={22} aria-hidden="true" /></span>
            <div><strong>{stats.active}</strong><span>Active</span><em>Currently operating</em></div>
          </div>
          <div className={`br-stat amber${stats.review ? ' hot' : ''}`}>
            <span className="br-tile yellow"><Clock size={22} aria-hidden="true" /></span>
            <div><strong>{stats.review}</strong><span>Under review</span></div>
            {stats.review > 0 && <button type="button" className="br-link" onClick={() => setParam('status', 'review', 'all')}>Review</button>}
          </div>
          <div className="br-stat">
            <span className="br-tile purple"><Stethoscope size={22} aria-hidden="true" /></span>
            <div><strong>{stats.therapists}</strong><span>Therapists assigned</span><em>+{therapistsThisMonth} this month</em></div>
          </div>
        </section>

        <section className="br-filters" aria-label="Filters">
          <div className="br-tabs" role="tablist" aria-label="Status">
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => setParam('status', t.key, 'all')}>
                {t.label} <span className="br-count">{counts[t.key] ?? 0}</span>
              </button>
            ))}
          </div>
          <label className="br-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setParam('q', e.target.value)} placeholder="Search branch, city or owner…" aria-label="Search branches" />
          </label>
          <label className="br-select">
            <MapIcon size={15} aria-hidden="true" /><span>Region</span>
            <select value={region} onChange={(e) => setParam('region', e.target.value)} aria-label="Region">
              <option value="">All</option>
              {regions.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </label>
          <label className="br-select">
            <span>Sort</span>
            <select value={sort} onChange={(e) => setParam('sort', e.target.value, 'therapists')} aria-label="Sort by">
              {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </label>
          <div className="br-toggle" role="group" aria-label="Layout">
            <button type="button" className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} aria-label="Grid view" onClick={() => setParam('view', 'grid', 'grid')}><LayoutGrid size={16} /></button>
            <button type="button" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} aria-label="List view" onClick={() => setParam('view', 'list', 'grid')}><List size={16} /></button>
          </div>
        </section>

        {loading ? (
          <p className="br-empty">Loading branches…</p>
        ) : loadError ? (
          <div className="br-empty"><p>{loadError}</p><button type="button" className="br-btn btn-line" onClick={() => { setLoading(true); load() }}>Try again</button></div>
        ) : visible.length === 0 ? (
          <div className="br-empty">
            <Building2 size={28} aria-hidden="true" />
            <p>{branches.length ? 'No branches match these filters.' : 'No branches yet.'}</p>
            {branches.length === 0 && <button type="button" className="br-btn primary" onClick={() => open('form', null)}><Plus size={16} /> Add branch</button>}
          </div>
        ) : view === 'grid' ? (
          <div className="br-grid">
            {visible.map((b) => <BranchCard key={b.id} b={b} menuOpen={menuId === b.id} onMenu={setMenuId} {...handlers} />)}
          </div>
        ) : (
          <BranchTable rows={visible} {...handlers} />
        )}

        <p className="br-footnote"><Info size={14} aria-hidden="true" /> Archived branches keep their patient records and history. Only the Super Admin can add, edit or archive branches.</p>
      </div>

      {dialog?.type === 'form' && (
        <AddBranchModal key={dialog.branch?.id || 'new'} branch={dialog.branch} initialSection={dialog.section} onManagerChanged={onManagerChanged} owners={owners} existingBranches={branches} onClose={close} onSaved={onSaved} />
      )}
      {dialog?.type === 'view' && <ViewDialog b={dialog.branch} onClose={close} />}
      {dialog?.type === 'review' && <ReviewDialog b={dialog.branch} onClose={close} onDone={onActionDone} run={runAction} />}
      {(dialog?.type === 'archive' || dialog?.type === 'restore') && (
        <ArchiveDialog b={dialog.branch} restore={dialog.type === 'restore'} onClose={close} run={runAction} onDone={onActionDone} />
      )}
      {dialog?.type === 'delete' && <DeleteDialog b={dialog.branch} onClose={close} onDone={onDeleted} />}
      {dialog?.type === 'deleted' && <DeletedDialog name={dialog.branch.name} onClose={close} />}
      {toast && <div className="br-toast" role="status"><CircleCheck size={16} /> {toast}</div>}
    </AdminPageShell>
  )
}
