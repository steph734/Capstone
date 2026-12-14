import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Archive, ArrowUpDown, CalendarDays, Check, ChevronDown, Eye, FileText, Filter, Lock, Mail, Pencil, Plus, RotateCcw, Search, Trash2, TriangleAlert, X } from 'lucide-react'
import { authFetch } from '../../../utils/session'
import { openSignedFile, API_BASE } from '../../../utils/api'
import { uploadDocument, DOC_ACCEPT } from '../../../utils/docUpload'
import {
  PAGE_SIZE, DEFAULT_SORT, SORT_OPTIONS, PRESETS, SPECIALTIES, EMPLOYMENT_TYPES, presetRange, dateLabel, rangeError, manilaToday, fmtDay, maskId,
  Pagination, useMedia, usePopover, Modal, useToast, StaffAvatar,
} from './staffKit'
import { ApplicationsPanel, ApplicationsModal } from './StaffApplications'
import './StaffDirectory.css'

const TABS = [['All', 'All'], ['Active', 'Active'], ['For review', 'For review'], ['Terminated', 'Terminated'], ['Archived', 'Archived']]
const STATUS_CHIP = { 'On duty': 'sd-chip-green', 'On leave': 'sd-chip-blue', 'Pending setup': 'sd-chip-amber', Invited: 'sd-chip-amber', Inactive: 'sd-chip-grey', Archived: 'sd-chip-grey', Terminated: 'sd-chip-grey' }
const DOT = { 'On duty': 'green', 'Pending setup': 'amber', Invited: 'amber', 'On leave': 'blue' }
const avatarSrc = (s) => (s.avatar ? `${API_BASE}${s.avatar}` : null)

// ── Dropdowns ────────────────────────────────────────────────────────────────
function DateFields({ draft, setDraft, error }) {
  const pick = (preset) => setDraft(preset === 'custom' ? { preset, from: draft.from || manilaToday(), to: draft.to || manilaToday() } : { preset, ...presetRange(preset) })
  return (
    <>
      <div className="sd-pills" role="radiogroup" aria-label="Date hired">
        {PRESETS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={draft.preset === k} className={`sd-pill-btn${draft.preset === k ? ' on' : ''}`} onClick={() => pick(k)}>{l}</button>)}
      </div>
      {draft.preset !== 'any' && (
        <div className="sd-dates">
          <label><span>From</span><input type="date" value={draft.from} max={draft.to || undefined} disabled={draft.preset !== 'custom'} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
          <label><span>To</span><input type="date" value={draft.to} min={draft.from || undefined} disabled={draft.preset !== 'custom'} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        </div>
      )}
      {error && <p className="sd-error" role="alert">{error}</p>}
    </>
  )
}

function SortOptions({ value, onPick, listRef }) {
  const onKey = (e) => {
    const radios = [...(listRef.current?.querySelectorAll('[role="radio"]') || [])]
    const i = radios.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); radios[(i + (e.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length]?.focus() }
  }
  return (
    <div ref={listRef} role="radiogroup" aria-label="Sort by" onKeyDown={onKey} className="sd-sort-list">
      {['First name', 'Last name', 'Date hired'].map((g) => (
        <div key={g} className="sd-sort-group">
          <h4 className="sd-cap">{g}</h4>
          {SORT_OPTIONS.filter((o) => o.group === g).map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} className={`sd-radio${value === o.value ? ' on' : ''}`} onClick={() => onPick(o.value)}>
              <span className="sd-radio-dot" aria-hidden="true" />{o.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

function DateDropdown({ preset, from, to, onApply }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ preset, from, to })
  const ref = useRef(null)
  const btn = useRef(null)
  usePopover(open, (refocus) => { setOpen(false); if (refocus) btn.current?.focus() }, ref)
  useEffect(() => { if (open) setDraft({ preset, from, to }) }, [open, preset, from, to])
  const err = rangeError(draft)
  const active = preset !== 'any'
  const clear = () => onApply({ preset: 'any', from: '', to: '' })
  return (
    <div className="sd-drop" ref={ref}>
      <button ref={btn} type="button" className={`sd-dropbtn${active ? ' active' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <CalendarDays size={16} aria-hidden="true" /><span className="sd-drop-k">Date hired</span><b>{dateLabel(preset, from, to)}</b>
        {active ? <span role="button" tabIndex={0} className="sd-drop-x" aria-label="Clear date hired" onClick={(e) => { e.stopPropagation(); clear() }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); clear() } }}><X size={14} aria-hidden="true" /></span> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      {open && (
        <div className="sd-panel-pop" role="dialog" aria-label="Date hired">
          <h3>Date hired</h3>
          <DateFields draft={draft} setDraft={setDraft} error={err} />
          <p className="sd-help">Shows staff hired in this period. Pending setup staff have no hire date yet.</p>
          <div className="sd-pop-actions">
            <button type="button" className="sd-btn-outline" onClick={() => { clear(); setOpen(false) }}>Clear</button>
            <button type="button" className="sd-btn-solid" disabled={Boolean(err) || (draft.preset === 'custom' && !draft.from && !draft.to)} onClick={() => { onApply(draft); setOpen(false) }}>Apply</button>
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
    <div className="sd-drop" ref={ref}>
      <button ref={btn} type="button" className="sd-dropbtn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ArrowUpDown size={16} aria-hidden="true" /><span className="sd-drop-k">Sort by</span><b>{cur.full}</b><ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && <div className="sd-panel-pop sort" role="dialog" aria-label="Sort by"><SortOptions value={sort} listRef={list} onPick={(v) => { onPick(v); setOpen(false); btn.current?.focus() }} /></div>}
    </div>
  )
}

// ── Modals ───────────────────────────────────────────────────────────────────
function Field({ label, error, children }) {
  return <label className="sd-field"><span className="sd-cap">{label}</span>{children}{error && <small className="sd-field-error" role="alert">{error}</small>}</label>
}

function ViewModal({ staff, initialTab = 'info', onClose, onEdit }) {
  const [tab, setTab] = useState(initialTab)
  const [docs, setDocs] = useState({ loading: false, error: '', items: null })
  const loadDocs = () => {
    setDocs({ loading: true, error: '', items: null })
    authFetch(`/api/staff/${staff.id}/documents`).then((d) => setDocs({ loading: false, error: '', items: d.documents, canUpload: d.canUpload })).catch((err) => setDocs({ loading: false, error: err.message || "Couldn't load documents", items: null }))
  }
  useEffect(() => { if (tab === 'docs' && !docs.items && !docs.loading) loadDocs() }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  // The owner can add or replace any document; the staff member is told when one of theirs is replaced.
  const [sending, setSending] = useState('')
  const [upError, setUpError] = useState('')
  const upload = async (type, file) => {
    setSending(type); setUpError('')
    try { await uploadDocument(`/api/owner/staff/${staff.id}/documents/${type}`, file); loadDocs() } catch (err) { setUpError(err.message) } finally { setSending('') }
  }
  const rows = [
    ['Employment', [['Branch', staff.branch], ['Date hired', staff.dateHired ? fmtDay(staff.dateHired) : '—'], ['Employment', staff.employment], ['Employee ID', staff.employeeId], ['Caseload', `${staff.caseload} ${staff.caseload === 1 ? 'patient' : 'patients'}`]]],
    ['Contact', [['Email', staff.email], ['Phone', staff.phone]]],
  ]
  const canEdit = !staff.terminated && !staff.archived // an archived record is restored or deleted, not edited
  return (
    <Modal label={`${staff.name}, details`} onClose={onClose} className="sd-view">
      <header className="sd-view-head">
        <StaffAvatar name={staff.name} src={avatarSrc(staff)} size={52} />
        <div className="sd-view-who"><h2>{staff.name}</h2><p>{staff.specialty || 'No specialty yet'}</p></div>
        <span className={`sd-chip ${STATUS_CHIP[staff.status] || 'sd-chip-grey'}`}>{staff.status}</span>
        <button type="button" className="sd-icon-btn round" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="sd-tabs" role="tablist">
        {[['info', 'Personal info'], ['docs', 'Documents']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`sd-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="sd-view-body">
        {tab === 'info' ? rows.map(([title, list]) => (
          <section key={title}>
            <h4 className="sd-cap">{title}</h4>
            <dl className="sd-rows">{list.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
          </section>
        )) : (
          <section>
            <p className="sd-lock-note"><Lock size={14} aria-hidden="true" />Documents are private. Every view and upload is recorded in the Audit Logs.</p>
            {upError && <p className="sd-error" role="alert">{upError}</p>}
            {docs.loading && <div aria-busy="true"><div className="sd-skel sd-skel-row" /><div className="sd-skel sd-skel-row" /></div>}
            {docs.error && <div className="sd-inline-state"><p>{docs.error}</p><button type="button" className="sd-btn-outline" onClick={loadDocs}>Retry</button></div>}
            {docs.items && (
              <ul className="sd-doc-list">
                {docs.items.map((d) => (
                  <li key={d.type} className="sd-doc wide">
                    <span className="sd-doc-icon" aria-hidden="true"><FileText size={16} /></span>
                    <span className="sd-doc-text"><b>{d.label}</b><small>{d.uploadedAt ? `Uploaded${d.uploadedBy ? ` by ${d.uploadedBy},` : ''} ${fmtDay(d.uploadedAt)}` : 'Not uploaded'}</small></span>
                    <span className={`sd-chip ${d.status === 'Verified' ? 'sd-chip-green' : 'sd-chip-amber'}`}>{d.status}</span>
                    {d.view ? <button type="button" className="sd-icon-btn" aria-label={`View ${d.label}`} title="View" onClick={() => openSignedFile(d.view.path, d.view.method)}><Eye size={16} aria-hidden="true" /></button> : <span className="sd-icon-btn ghost" aria-hidden="true" />}
                    {docs.canUpload && (
                      <label className="sd-btn-outline sd-doc-up">
                        {sending === d.type ? 'Uploading…' : d.view ? 'Replace' : 'Upload'}
                        <input type="file" className="sr-only" accept={DOC_ACCEPT} disabled={Boolean(sending)} aria-label={`${d.view ? 'Replace' : 'Upload'} ${d.label}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(d.type, f) }} />
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <footer className="sd-modal-foot">
        <button type="button" className={tab === 'docs' || !canEdit ? 'sd-btn-outline full' : 'sd-btn-outline'} onClick={onClose}>Close</button>
        {tab === 'info' && canEdit && <button type="button" className="sd-btn-solid" onClick={() => onEdit(staff)}><Pencil size={15} aria-hidden="true" />Edit information</button>}
      </footer>
    </Modal>
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PH_RE = /^(?:\+?63|0)9\d{9}$/
function EditModal({ staff, branches, onClose, onSaved, onViewDocs }) {
  const [first, ...rest] = staff.name.split(' ')
  const initial = useMemo(() => ({
    firstName: staff.firstName || first, lastName: staff.lastName || rest.join(' '), specialty: staff.specialty || '', branchId: staff.branchId,
    dutyStatus: staff.duty === 'Terminated' ? 'Inactive' : staff.duty, dateHired: staff.dateHired || '', employment: staff.employment || '', email: staff.email || '', phone: staff.phone || '',
  }), [staff]) // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState(initial)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [topError, setTopError] = useState('')
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })) }
  const changed = Object.keys(initial).filter((k) => String(f[k]).trim() !== String(initial[k]).trim())
  const warn = staff.caseload > 0 && (changed.includes('specialty') || changed.includes('branchId'))

  const validate = () => {
    const e = {}
    if (!f.firstName.trim()) e.firstName = 'First name is required.'
    if (!f.lastName.trim()) e.lastName = 'Last name is required.'
    if (!EMAIL_RE.test(f.email.trim())) e.email = 'Enter a valid email address.'
    if (f.phone.trim() && !PH_RE.test(f.phone.replace(/[\s-]/g, ''))) e.phone = 'Use a Philippine mobile number, like 0917 555 0142.'
    if (f.dateHired && f.dateHired > manilaToday()) e.dateHired = 'The hire date cannot be in the future.'
    return e
  }
  const save = async () => {
    const e = validate()
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true); setTopError('')
    const body = {}
    changed.forEach((k) => { body[k] = typeof f[k] === 'string' ? f[k].trim() : f[k] })
    try {
      const out = await authFetch(`/api/staff/${staff.id}`, { method: 'PATCH', body })
      onSaved(out.staff)
    } catch (err) {
      if (err.fields) setErrors(err.fields)
      setTopError(err.fields ? '' : err.message || 'Could not save. Please try again.')
    } finally { setBusy(false) }
  }
  const specialtyFull = SPECIALTIES.map(([, full]) => full)
  const legacySpecialty = f.specialty && !specialtyFull.includes(f.specialty)
  return (
    <Modal label={`Edit ${staff.name}`} onClose={onClose} locked={busy} className="sd-edit">
      <header className="sd-edit-head">
        <div><h2>Edit staff</h2><p>Update {staff.name}&apos;s information</p></div>
        <button type="button" className="sd-icon-btn round" onClick={onClose} disabled={busy} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="sd-edit-body">
        <div className="sd-grid2">
          <Field label="First name" error={errors.firstName}><input data-autofocus value={f.firstName} maxLength={60} onChange={(e) => set('firstName', e.target.value)} aria-invalid={Boolean(errors.firstName)} /></Field>
          <Field label="Last name" error={errors.lastName}><input value={f.lastName} maxLength={60} onChange={(e) => set('lastName', e.target.value)} aria-invalid={Boolean(errors.lastName)} /></Field>
        </div>
        <div className="sd-field"><span className="sd-cap" id="sd-spec-l">Therapy specialty</span>
          <div className="sd-pills" role="radiogroup" aria-labelledby="sd-spec-l">
            {SPECIALTIES.map(([short, full]) => <button key={full} type="button" role="radio" aria-checked={f.specialty === full} className={`sd-pill-btn${f.specialty === full ? ' on' : ''}`} onClick={() => set('specialty', full)}>{short}</button>)}
            <button type="button" role="radio" aria-checked={f.specialty === ''} className={`sd-pill-btn${f.specialty === '' ? ' on' : ''}`} onClick={() => set('specialty', '')}>Unassigned</button>
            {legacySpecialty && <button type="button" role="radio" aria-checked className="sd-pill-btn on">{f.specialty}</button>}
          </div>
          {errors.specialty && <small className="sd-field-error" role="alert">{errors.specialty}</small>}
        </div>
        <div className="sd-grid2">
          <Field label="Branch" error={errors.branchId}>
            <select value={f.branchId} onChange={(e) => set('branchId', e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </Field>
          <Field label="Duty status" error={errors.dutyStatus}>
            <select value={f.dutyStatus} onChange={(e) => set('dutyStatus', e.target.value)}>{['On duty', 'On leave', 'Inactive'].map((s) => <option key={s}>{s}</option>)}</select>
          </Field>
          <Field label="Date hired" error={errors.dateHired}><input type="date" value={f.dateHired} max={manilaToday()} onChange={(e) => set('dateHired', e.target.value)} disabled={!staff.dateHired && staff.status === 'Pending setup'} title={staff.status === 'Pending setup' ? 'Set when setup is finished' : undefined} /></Field>
          <Field label="Employment" error={errors.employment}>
            <select value={f.employment} onChange={(e) => set('employment', e.target.value)}>{!f.employment && <option value="">Not set</option>}{EMPLOYMENT_TYPES.map((s) => <option key={s}>{s}</option>)}</select>
          </Field>
          <Field label="Email" error={errors.email}><input type="email" inputMode="email" value={f.email} onChange={(e) => set('email', e.target.value)} aria-invalid={Boolean(errors.email)} /></Field>
          <Field label="Phone" error={errors.phone}><input type="tel" inputMode="tel" placeholder="0917 555 0142" value={f.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={Boolean(errors.phone)} /></Field>
        </div>
        {changed.includes('email') && <p className="sd-note">We will email {f.firstName || 'them'} at the new address and the old one. They should check the new address before they sign in next.</p>}
        {warn && <p className="sd-note warn" role="status">{staff.firstName || first} has {staff.caseload} active {staff.caseload === 1 ? 'patient' : 'patients'}. Their appointments stay assigned until you reassign them.</p>}
        <div className="sd-lock-row">
          <Lock size={16} aria-hidden="true" />
          <div><b>Documents</b><small>View, replace or add them on the Documents tab.</small></div>
          <button type="button" className="sd-link" onClick={() => onViewDocs(staff)}>View</button>
        </div>
        {topError && <p className="sd-error" role="alert">{topError}</p>}
      </div>
      <footer className="sd-modal-foot">
        <button type="button" className="sd-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="sd-btn-solid" onClick={save} disabled={busy || changed.length === 0}>{busy ? 'Saving…' : 'Save changes'}</button>
      </footer>
    </Modal>
  )
}

function ArchiveDialog({ staff, restoring, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { const out = await authFetch(`/api/staff/${staff.id}/archive`, { method: 'POST', body: { archived: !restoring } }); onDone(out.staff, restoring) } catch (err) { setError(err.message || 'Something went wrong.') } finally { setBusy(false) }
  }
  return (
    <Modal label={restoring ? 'Restore staff' : 'Archive staff'} onClose={onClose} locked={busy} className="sd-confirm">
      <h2>{restoring ? `Restore ${staff.name}?` : `Archive ${staff.name}?`}</h2>
      <p>{restoring ? 'They will be listed with active staff again and can be assigned to patients.' : 'They will no longer be assignable to patients. You can restore them later.'}</p>
      {error && <p className="sd-error" role="alert">{error}</p>}
      <div className="sd-modal-foot flat">
        <button type="button" className="sd-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="sd-btn-solid" onClick={go} disabled={busy} data-autofocus>{busy ? 'Please wait…' : restoring ? 'Restore' : 'Archive'}</button>
      </div>
    </Modal>
  )
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const HISTORY_LABEL = { appointments: 'appointment', therapy_notes: 'session note', attendance: 'attendance record', leave_request: 'leave request', patient_assign: 'patient assignment' }

// "Delete permanently?" The server decides whether it is allowed (GET delete-check) and checks again when deleting.
// Only an archived staff member with no appointment / note / attendance history can be deleted: that history is not ours to erase.
export function DeleteDialog({ staff, onClose, onDone }) {
  const [check, setCheck] = useState(null) // { canDelete, reason, dependents } | { error }
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    authFetch(`/api/staff/${staff.id}/delete-check`).then((d) => { if (alive) setCheck(d) }).catch((e) => { if (alive) setCheck({ error: e.message || 'Could not check this staff member.' }) })
    return () => { alive = false }
  }, [staff.id])

  const matches = typed.trim() === staff.name
  const go = async () => {
    setBusy(true); setError('')
    try { await authFetch(`/api/staff/${staff.id}/permanent`, { method: 'DELETE', body: { confirmName: typed.trim() } }); onDone(staff) } catch (err) {
      setError(err.message || 'Could not delete this staff member.'); setBusy(false)
      if (err.code === 'STAFF_NOT_DELETABLE') setCheck({ canDelete: false, reason: err.message, dependents: err.data?.dependents || {} })
    }
  }
  const linked = Object.entries(check?.dependents || {}).filter(([, n]) => n > 0).map(([k, n]) => plural(n, HISTORY_LABEL[k] || k))

  return (
    <Modal label="Delete staff permanently" onClose={onClose} locked={busy} className="sd-confirm">
      <h2>Delete {staff.name} permanently?</h2>
      {!check && <p>Checking what is linked to {staff.name}…</p>}
      {check?.error && <p className="sd-error" role="alert">{check.error}</p>}
      {check && !check.error && !check.canDelete && (
        <div className="sd-del-blocked" role="status">
          <TriangleAlert size={20} aria-hidden="true" />
          <div>
            <strong>{staff.name} cannot be deleted</strong>
            <p>{check.reason}</p>
            {linked.length > 0 && <p>Still linked: <b>{linked.join(', ')}</b>.</p>}
            <p>You can keep them archived. Archived staff are hidden from the active list and cannot be assigned to patients.</p>
          </div>
        </div>
      )}
      {check?.canDelete && (
        <>
          <p>This deletes <b>{staff.name}</b>, their sign-in account, documents and invites from the system and the database. It cannot be undone. The deletion is recorded in the Audit Logs.</p>
          <label className="sd-del-label" htmlFor="sd-del-name">Type <b>{staff.name}</b> to confirm</label>
          <input id="sd-del-name" className="sd-del-input" value={typed} autoComplete="off" autoFocus onChange={(e) => { setTyped(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter' && matches && !busy) go() }} />
        </>
      )}
      {error && check?.canDelete !== false && <p className="sd-error" role="alert">{error}</p>}
      <div className="sd-modal-foot flat">
        <button type="button" className="sd-btn-outline" onClick={onClose} disabled={busy}>{check && !check.canDelete ? 'Close' : 'Cancel'}</button>
        {(!check || check.canDelete) && <button type="button" className="sd-btn-danger" onClick={go} disabled={!check?.canDelete || !matches || busy}>{busy ? 'Deleting…' : 'Delete permanently'}</button>}
      </div>
    </Modal>
  )
}

// A new temporary password and sign-in link; the old ones stop working. Nobody but the staff member sees them.
function ResendDialog({ staff, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await authFetch(`/api/owner/staff/${staff.id}/invite`, { method: 'POST', body: {} }); onDone(staff) } catch (err) { setError(err.message || 'Could not send the email.'); setBusy(false) }
  }
  return (
    <Modal label="Resend login" onClose={onClose} locked={busy} className="sd-confirm">
      <h2>Resend login to {staff.name}?</h2>
      <p>We email a new temporary password and sign-in link to {staff.email}. The earlier ones stop working right away.</p>
      {error && <p className="sd-error" role="alert">{error}</p>}
      <div className="sd-modal-foot flat">
        <button type="button" className="sd-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="sd-btn-solid" onClick={go} disabled={busy} data-autofocus>{busy ? 'Sending…' : 'Resend login'}</button>
      </div>
    </Modal>
  )
}

// One success dialog for archive, restore and permanent delete.
export function DoneDialog({ title, children, onClose }) {
  return (
    <Modal label={title} onClose={onClose} className="sd-confirm sd-done">
      <span className="sd-done-check" aria-hidden="true"><Check size={30} strokeWidth={3} /></span>
      <h2>{title}</h2>
      <p>{children}</p>
      <div className="sd-modal-foot flat"><button type="button" className="sd-btn-solid" onClick={onClose} data-autofocus>Done</button></div>
    </Modal>
  )
}

// ── Page body ────────────────────────────────────────────────────────────────
export default function StaffDirectory({ onAddStaff, refreshKey = 0 }) {
  const [params, setParams] = useSearchParams()
  const mobile = useMedia('(max-width: 639px)')
  const size = mobile ? PAGE_SIZE.mobile : PAGE_SIZE.web
  const q = params.get('q') || ''
  const tab = TABS.some(([k]) => k === params.get('status')) ? params.get('status') : 'All'
  const branch = params.get('branch') || 'All'
  const sort = SORT_OPTIONS.some((o) => o.value === params.get('sort')) ? params.get('sort') : DEFAULT_SORT
  const preset = PRESETS.some(([k]) => k === params.get('preset')) ? params.get('preset') : 'any'
  const from = preset === 'any' ? '' : params.get('from') || ''
  const to = preset === 'any' ? '' : params.get('to') || ''
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1)
  const [toast, showToast] = useToast()

  // Filters live in the URL (refresh and Back keep them). Anything but the page itself sends you back to page 1.
  const update = (patch, keepPage) => setParams((old) => {
    const next = new URLSearchParams(old)
    Object.entries(patch).forEach(([k, v]) => { if (v === '' || v == null || v === 'All' || v === 'any' || (k === 'sort' && v === DEFAULT_SORT)) next.delete(k); else next.set(k, String(v)) })
    if (patch.preset === 'any') { next.delete('from'); next.delete('to') }
    if (!keepPage) next.delete('page')
    return next
  }, { replace: false })

  const [searchText, setSearchText] = useState(q)
  useEffect(() => { setSearchText(q) }, [q])
  useEffect(() => { const t = setTimeout(() => { if (searchText.trim() !== q) update({ q: searchText.trim() }) }, 300); return () => clearTimeout(t) }, [searchText]) // eslint-disable-line react-hooks/exhaustive-deps

  const [data, setData] = useState({ items: [], total: 0, pages: 1, counts: null, branches: [], branchList: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [apps, setApps] = useState(null)
  const [appsLoading, setAppsLoading] = useState(true)
  const [appsError, setAppsError] = useState(false)
  const [version, setVersion] = useState(0)
  const [modal, setModal] = useState(null) // { kind: 'view' | 'edit' | 'archive' | 'apps', ... }
  const [sheet, setSheet] = useState(false)
  const [sheetDraft, setSheetDraft] = useState({ preset, from, to })
  const gridRef = useRef(null)
  const reqId = useRef(0)
  const reload = () => setVersion((v) => v + 1)

  const forReviewTab = tab === 'For review'
  useEffect(() => {
    if (forReviewTab) { setLoading(false); return undefined }
    const id = ++reqId.current
    setLoading(true); setError('')
    const qs = new URLSearchParams({ page: String(page), limit: String(size), sort })
    if (tab !== 'All') qs.set('status', tab)
    if (branch !== 'All') qs.set('branch', branch)
    if (q) qs.set('q', q)
    if (from) qs.set('hiredFrom', from)
    if (to) qs.set('hiredTo', to)
    authFetch(`/api/staff?${qs}`)
      .then((d) => { if (id === reqId.current) setData(d) })
      .catch((err) => { if (id === reqId.current) setError(err.message || "Couldn't load staff") })
      .finally(() => { if (id === reqId.current) setLoading(false) })
    return undefined
  }, [page, size, q, tab, branch, sort, from, to, version, refreshKey, forReviewTab])

  useEffect(() => {
    setAppsLoading(true); setAppsError(false)
    authFetch(`/api/staff/applications${forReviewTab ? '' : '?limit=2'}`)
      .then((d) => setApps(d)).catch(() => setAppsError(true)).finally(() => setAppsLoading(false))
  }, [version, refreshKey, forReviewTab])

  // The counts are only returned with a list request; on the For review tab keep the last ones.
  useEffect(() => { if (!loading && !error && page > data.pages) update({ page: data.pages }, true) }, [loading, error, page, data.pages]) // eslint-disable-line react-hooks/exhaustive-deps

  const counts = data.counts
  const branchOptions = data.branchList || []
  const goPage = (n) => { update({ page: n }, true); gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const applyDate = (d) => update({ preset: d.preset, from: d.from, to: d.to })
  const clearAll = () => { setSearchText(''); setParams(new URLSearchParams()) }
  const chips = [
    ...(sort !== DEFAULT_SORT ? [{ key: 'sort', label: (SORT_OPTIONS.find((o) => o.value === sort) || {}).full, clear: () => update({ sort: DEFAULT_SORT }) }] : []),
    ...(preset !== 'any' ? [{ key: 'date', label: `Hired: ${dateLabel(preset, from, to)}`, clear: () => applyDate({ preset: 'any', from: '', to: '' }) }] : []),
    ...(branch !== 'All' ? [{ key: 'branch', label: branch, clear: () => update({ branch: 'All' }) }] : []),
    ...(tab !== 'All' ? [{ key: 'tab', label: tab, clear: () => update({ status: 'All' }) }] : []),
  ]
  const filtered = chips.length > 0 || Boolean(q)
  const sheetErr = rangeError(sheetDraft)

  // After an edit / archive: swap the row in place (no full reload), then refresh counts quietly.
  const patchRow = (row) => setData((d) => ({ ...d, items: d.items.map((s) => (s.id === row.id ? row : s)) }))
  const afterSave = (row) => { patchRow(row); setModal(null); showToast('Changes saved'); reload() }
  const afterArchive = (row, restored) => { setModal({ kind: 'done', title: restored ? 'Staff restored' : 'Staff archived', text: restored ? `${row.name} is listed with active staff again and can be assigned to patients.` : `${row.name} was moved to Archived. They can no longer be assigned to patients, and you can restore them any time.` }); reload() }
  const afterDelete = (s) => { setModal({ kind: 'done', title: 'Staff permanently deleted', text: `${s.name} was deleted from the system and the database. It was recorded in the Audit Logs.` }); reload() }
  const onAppsChanged = () => reload()

  const stats = [
    ['sd-s-total', counts?.total, 'Total staff', 'All'],
    ['sd-s-review', counts?.forReview ?? apps?.total, 'For review', 'For review'],
    ['sd-s-spec', counts?.specialties, 'Specialties', null],
    ['sd-s-arch', counts?.archived, 'Archived', 'Archived'],
  ]
  const tabCount = { Active: counts?.active, 'For review': counts?.forReview ?? apps?.total, Terminated: counts?.terminated, Archived: counts?.archived }

  const actions = (s) => (
    <div className="sd-actions">
      <button type="button" className="sd-icon-btn view" onClick={() => setModal({ kind: 'view', staff: s })} title="View" aria-label={`View ${s.name}`}><Eye size={16} aria-hidden="true" /></button>
      {s.status === 'Invited' && <button type="button" className="sd-icon-btn mute" onClick={() => setModal({ kind: 'resend', staff: s })} title="Resend login" aria-label={`Resend login to ${s.name}`}><Mail size={16} aria-hidden="true" /></button>}
      {!s.terminated && (s.archived
        ? <button type="button" className="sd-icon-btn danger" onClick={() => setModal({ kind: 'delete', staff: s })} title="Delete permanently" aria-label={`Delete ${s.name} permanently`}><Trash2 size={16} aria-hidden="true" /></button>
        : <button type="button" className="sd-icon-btn edit" onClick={() => setModal({ kind: 'edit', staff: s })} title="Edit" aria-label={`Edit ${s.name}`}><Pencil size={16} aria-hidden="true" /></button>)}
      {!s.terminated && !mobile && (s.archived
        ? <button type="button" className="sd-icon-btn mute" onClick={() => setModal({ kind: 'archive', staff: s, restoring: true })} title="Restore" aria-label={`Restore ${s.name}`}><RotateCcw size={16} aria-hidden="true" /></button>
        : <button type="button" className="sd-icon-btn mute" onClick={() => setModal({ kind: 'archive', staff: s })} title="Archive" aria-label={`Archive ${s.name}`}><Archive size={16} aria-hidden="true" /></button>)}
    </div>
  )

  return (
    <div className="sd-root">
      <div className="sd-stats" role="group" aria-label="Staff summary">
        {stats.map(([cls, n, label, go], i) => (
          <Fragment key={label}>
            {i > 0 && <div className="sd-stat-sep" />}
            <button type="button" className={`sd-stat ${cls}${go && tab === go ? ' sel' : ''}`} disabled={!go} onClick={() => go && update({ status: go })} aria-pressed={go ? tab === go : undefined}>
              <span className="sd-stat-num">{n == null ? '–' : n}</span><span className="sd-stat-lbl">{label}</span>
            </button>
          </Fragment>
        ))}
      </div>

      {(tab === 'All' || forReviewTab) && (
        <ApplicationsPanel data={apps} loading={appsLoading} error={appsError} max={forReviewTab ? 100 : 2}
          onOpen={(id) => setModal({ kind: 'apps', id })} onSeeAll={() => setModal({ kind: 'apps', id: null })}
          onRetry={reload} />
      )}
      {forReviewTab && !appsLoading && !appsError && (!apps || apps.total === 0) && (
        <div className="sd-state"><p>No applications to review</p><button type="button" className="sd-btn-solid" onClick={() => update({ status: 'All' })}>Back to all staff</button></div>
      )}

      {!forReviewTab && (
        <>
          <div className="sd-toolbar">
            <div className="sd-search-wrap">
              <Search size={16} className="sd-search-icon" aria-hidden="true" />
              <input className="sd-search" aria-label="Search staff" placeholder={mobile ? 'Search staff' : 'Search by name or specialty'} value={searchText} onChange={(e) => setSearchText(e.target.value)} />
            </div>
            <button type="button" className="sd-filters-btn" onClick={() => { setSheetDraft({ preset, from, to }); setSheet(true) }} aria-haspopup="dialog"><Filter size={17} aria-hidden="true" />Filters{chips.length > 0 && <span className="sd-badge">{chips.length}</span>}</button>
            <select className="sd-branch" aria-label="Branch" value={branch} onChange={(e) => update({ branch: e.target.value })}>
              <option value="All">All branches</option>
              {(data.branches || []).map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div className="sd-toolbar2">
            <div className="sd-filter-tabs" role="tablist" aria-label="Staff status">
              {TABS.map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={`sd-filter-tab${tab === k ? ' on' : ''}`} onClick={() => update({ status: k })}>
                  {label}{tabCount[k] != null ? ` (${tabCount[k]})` : ''}
                </button>
              ))}
            </div>
            <div className="sd-toolbar-right"><DateDropdown preset={preset} from={from} to={to} onApply={applyDate} /><SortDropdown sort={sort} onPick={(v) => update({ sort: v })} /></div>
          </div>
          {chips.length > 0 && (
            <div className="sd-chips" aria-label="Active filters">
              {chips.map((c) => <span key={c.key} className="sd-chipx">{c.label}<button type="button" onClick={c.clear} aria-label={`Remove ${c.label}`}><X size={12} aria-hidden="true" /></button></span>)}
            </div>
          )}

          <section className="sd-card-table" ref={gridRef} aria-busy={loading}>
            <header className="sd-table-head"><h2>Employees</h2><button type="button" className="sd-btn-solid" onClick={onAddStaff}><Plus size={16} aria-hidden="true" />Add staff</button></header>
            {error ? (
              <div className="sd-state"><p>Couldn&apos;t load staff</p><button type="button" className="sd-btn-solid" onClick={reload}>Retry</button></div>
            ) : loading ? (
              <div className="sd-skel-list">{Array.from({ length: size }, (_, i) => <div key={i} className="sd-skel sd-skel-row" aria-hidden="true" />)}</div>
            ) : data.items.length === 0 ? (
              <div className="sd-state">
                <p>{filtered ? 'No staff match these filters' : tab === 'All' ? 'No staff yet. Add your first team member.' : `No ${tab.toLowerCase()} staff.`}</p>
                {filtered && <button type="button" className="sd-btn-solid" onClick={clearAll}>Clear filters</button>}
              </div>
            ) : mobile ? (
              <ul className="sd-cards">
                {data.items.map((s) => (
                  <li key={s.id} className="sd-staff-card">
                    <div className="sd-card-top">
                      <span className="sd-avatar-wrap"><StaffAvatar name={s.name} src={avatarSrc(s)} size={48} /><span className={`sd-dot ${DOT[s.status] || 'grey'}`} /></span>
                      <div className="sd-who"><strong>{s.name}</strong><span>{s.specialty || 'No specialty'}</span></div>
                      <span className={`sd-chip ${STATUS_CHIP[s.status] || 'sd-chip-grey'}`}>{s.status}</span>
                    </div>
                    <div className="sd-card-bottom">
                      <div><small>Date hired</small><b>{s.dateHired ? fmtDay(s.dateHired) : '—'}</b></div>
                      <div><small>Caseload</small><b>{s.caseload} {s.caseload === 1 ? 'patient' : 'patients'}</b></div>
                      {actions(s)}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="sd-table-scroll">
                <table className="sd-table">
                  <thead><tr><th>Employee ID</th><th>Full name</th><th>Date hired</th><th>Status</th><th>Caseload</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {data.items.map((s) => (
                      <tr key={s.id}>
                        <td className="sd-muted">{maskId(s.employeeId)}</td>
                        <td>
                          <div className="sd-person">
                            <span className="sd-avatar-wrap"><StaffAvatar name={s.name} src={avatarSrc(s)} size={40} /><span className={`sd-dot ${DOT[s.status] || 'grey'}`} /></span>
                            <div className="sd-who"><strong>{s.name}</strong><span>{s.specialty || 'No specialty'}</span></div>
                          </div>
                        </td>
                        <td className="sd-strong">{s.dateHired ? fmtDay(s.dateHired) : '—'}</td>
                        <td><span className={`sd-chip ${STATUS_CHIP[s.status] || 'sd-chip-grey'}`}>{s.status}</span></td>
                        <td>{s.caseload} {s.caseload === 1 ? 'patient' : 'patients'}</td>
                        <td>{actions(s)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!error && !loading && data.total > 0 && <Pagination page={Math.min(page, data.pages)} pages={data.pages} total={data.total} size={size} busy={loading} onPage={goPage} />}
          </section>
        </>
      )}

      {sheet && (
        <div className="sd-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSheet(false) }}>
          <div className="sd-sheet" role="dialog" aria-modal="true" aria-label="Filters">
            <span className="sd-handle" aria-hidden="true" />
            <div className="sd-sheet-head"><h2>Filters</h2><button type="button" className="sd-link" onClick={() => { setSheetDraft({ preset: 'any', from: '', to: '' }); update({ sort: DEFAULT_SORT, branch: 'All', preset: 'any', from: '', to: '', status: 'All' }) }}>Reset</button></div>
            <div className="sd-sheet-body">
              <h4 className="sd-cap">Date hired</h4>
              <DateFields draft={sheetDraft} setDraft={(d) => { setSheetDraft(d); if (!rangeError(d)) applyDate(d) }} error={sheetErr} />
              <h4 className="sd-cap">Sort by</h4>
              <div className="sd-sort-flat" role="radiogroup" aria-label="Sort by">
                {SORT_OPTIONS.map((o) => <button key={o.value} type="button" role="radio" aria-checked={sort === o.value} className={`sd-radio${sort === o.value ? ' on' : ''}`} onClick={() => update({ sort: o.value })}><span className="sd-radio-dot" aria-hidden="true" />{o.full}</button>)}
              </div>
              <h4 className="sd-cap">Branch</h4>
              <select className="sd-branch wide" aria-label="Branch" value={branch} onChange={(e) => update({ branch: e.target.value })}>
                <option value="All">All branches</option>
                {(data.branches || []).map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
              <h4 className="sd-cap">Status</h4>
              <div className="sd-pills" role="radiogroup" aria-label="Status">
                {TABS.filter(([k]) => k !== 'For review').map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={tab === k} className={`sd-pill-btn${tab === k ? ' on' : ''}`} onClick={() => update({ status: k })}>{l}</button>)}
              </div>
            </div>
            <button type="button" className="sd-btn-solid big" onClick={() => setSheet(false)}>{loading ? 'Show staff' : `Show ${data.total} staff`}</button>
          </div>
        </div>
      )}

      {modal?.kind === 'view' && <ViewModal staff={modal.staff} initialTab={modal.tab} onClose={() => setModal(null)} onEdit={(s) => setModal({ kind: 'edit', staff: s })} />}
      {modal?.kind === 'edit' && <EditModal staff={modal.staff} branches={branchOptions} onClose={() => setModal(null)} onSaved={afterSave} onViewDocs={(s) => setModal({ kind: 'view', staff: s, tab: 'docs' })} />}
      {modal?.kind === 'delete' && <DeleteDialog staff={modal.staff} onClose={() => setModal(null)} onDone={afterDelete} />}
      {modal?.kind === 'resend' && <ResendDialog staff={modal.staff} onClose={() => setModal(null)} onDone={(s) => setModal({ kind: 'done', title: 'Login sent', text: `We emailed a new login to ${s.email}.` })} />}
      {modal?.kind === 'done' && <DoneDialog title={modal.title} onClose={() => setModal(null)}>{modal.text}</DoneDialog>}
      {modal?.kind === 'archive' && <ArchiveDialog staff={modal.staff} restoring={modal.restoring} onClose={() => setModal(null)} onDone={afterArchive} />}
      {modal?.kind === 'apps' && <ApplicationsModal initialId={modal.id} branches={branchOptions} onClose={() => setModal(null)} onChanged={onAppsChanged} toast={showToast} />}
      {toast}
    </div>
  )
}
