import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Eye, FileText, Lock, RefreshCw, Send, Users, X } from 'lucide-react'
import { authFetch } from '../../../utils/session'
import { openSignedFile } from '../../../utils/api'
import { Modal, StaffAvatar, fmtDay, manilaToday, useMedia } from './staffKit'
import PaoPanda from '../../../components/PaoPanda'

// "For review": the panel on the Staff page (two rows) and the "Staff applications" modal (every applicant).
export const APP_CHIP = {
  documents_received: { label: 'Ready for decision', cls: 'sd-chip-orange' },
  invited: { label: 'Invited', cls: 'sd-chip-grey' },
  uploading: { label: 'Uploading', cls: 'sd-chip-blue' },
  needs_reupload: { label: 'Needs re-upload', cls: 'sd-chip-amber' },
}
const chipOf = (a) => APP_CHIP[a.status] || APP_CHIP.invited
export const AppChip = ({ app }) => <span className={`sd-chip ${chipOf(app).cls}`}>{chipOf(app).label}</span>

function DocSummary({ app }) {
  if (app.ready) return <span className="sd-doc-sum ok">All {app.total} received</span>
  if (app.reupload > 0) return <span className="sd-doc-sum warn">{app.reupload} needs re-upload</span>
  return <span className="sd-doc-sum warn">{app.missing} missing</span>
}

// ── Panel on the page ─────────────────────────────────────────────────────────
export function ApplicationsPanel({ data, loading, error, onOpen, onSeeAll, onRetry, max = 2 }) {
  if (error) return <section className="sd-panel"><div className="sd-panel-error"><p>Couldn&apos;t load applications</p><button type="button" className="sd-btn-outline" onClick={onRetry}>Retry</button></div></section>
  if (loading && !data) return <section className="sd-panel" aria-busy="true"><div className="sd-skel sd-skel-row" /><div className="sd-skel sd-skel-row" /></section>
  if (!data || data.total === 0) return null // nobody to review: the whole panel is hidden
  return (
    <section className="sd-panel" aria-label="For review">
      <header className="sd-panel-head">
        <span className="sd-panel-icon" aria-hidden="true"><Users size={18} /></span>
        <h2>For review</h2>
        {data.readyCount > 0 && <span className="sd-chip sd-chip-blue">{data.readyCount} ready for decision</span>}
        <button type="button" className="sd-seeall" onClick={() => onSeeAll()}>See all ({data.total}) <ChevronRight size={14} aria-hidden="true" /></button>
      </header>
      <ul className="sd-app-rows">
        {data.items.slice(0, max).map((a) => (
          <li key={a.id} className="sd-app-row">
            <StaffAvatar name={a.name} size={40} tone="blue" />
            <div className="sd-app-who"><strong>{a.name}</strong><span>{a.role}</span></div>
            <div className="sd-app-meta sd-app-applied"><small>Applied on</small><b>{fmtDay(a.appliedOn)}</b></div>
            <div className="sd-app-meta sd-app-docs"><small>Documents</small><DocSummary app={a} /></div>
            <AppChip app={a} />
            <button type="button" className={a.status === 'documents_received' ? 'sd-btn-solid' : 'sd-btn-outline'} onClick={() => onOpen(a.id)} aria-label={`${a.status === 'documents_received' ? 'Review' : 'Open'} ${a.name}'s application`}>
              {a.status === 'documents_received' ? 'Review' : 'Open'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── Modal ─────────────────────────────────────────────────────────────────────
function RequestUploadStep({ app, busy, error, onCancel, onSend }) {
  const options = app.documents.filter((d) => d.received || d.reupload)
  const [type, setType] = useState(options[0]?.type || '')
  const [note, setNote] = useState('')
  return (
    <div className="sd-step" role="group" aria-label="Request a new upload">
      <h4>Which document needs a new upload?</h4>
      <div className="sd-step-radios" role="radiogroup" aria-label="Document">
        {options.map((d) => <button key={d.type} type="button" role="radio" aria-checked={type === d.type} className={`sd-pill-btn${type === d.type ? ' on' : ''}`} onClick={() => setType(d.type)}>{d.label}</button>)}
      </div>
      <label className="sd-field"><span>Note to {app.name.split(' ')[0]} <em>(required)</em></span>
        <textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should they fix?" />
      </label>
      {error && <p className="sd-error" role="alert">{error}</p>}
      <div className="sd-step-actions">
        <button type="button" className="sd-btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sd-btn-orange" disabled={busy || !type || !note.trim()} onClick={() => onSend(type, note.trim())}><Send size={15} aria-hidden="true" />{busy ? 'Sending…' : 'Send request'}</button>
      </div>
    </div>
  )
}

function Detail({ app, branches, onBack, mobile, act, busyKey, error }) {
  const [date, setDate] = useState(app.suggestedDate)
  const [branchId, setBranchId] = useState(app.branchId)
  const [asking, setAsking] = useState(false)
  useEffect(() => { setDate(app.suggestedDate); setBranchId(app.branchId); setAsking(false) }, [app.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = app.status !== 'documents_received' || !app.ready
  const busy = Boolean(busyKey)
  const todayMax = manilaToday()
  const dateOk = date && date <= new Date(Date.parse(`${todayMax}T00:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10)
  const approve = () => act('approve', { dateHired: date, branchId })
  const remindedRecently = app.remindedAt && Date.now() - new Date(app.remindedAt).getTime() < 86400000

  const info = [
    ['Applied for', app.role], ['Branch', app.branch || '—'], ['Employment', app.employment || '—'], ['Email', app.email || '—'], ['Phone', app.phone || '—'],
  ]
  const docs = (
    <section className="sd-docs" aria-label="Documents, view only">
      <h4 className="sd-cap">Documents (view only) <Lock size={13} aria-hidden="true" /></h4>
      <ul className="sd-doc-grid">
        {app.documents.map((d) => (
          <li key={d.type} className="sd-doc">
            <span className="sd-doc-icon" aria-hidden="true"><FileText size={16} /></span>
            <span className="sd-doc-name">{d.label}</span>
            <span className={`sd-chip ${d.received ? 'sd-chip-green' : 'sd-chip-amber'}`}>{d.received ? 'Received' : d.reupload ? 'Needs re-upload' : 'Missing'}</span>
            {d.view && !d.reupload ? <button type="button" className="sd-icon-btn" aria-label={`View ${d.label}`} title="View" onClick={() => openSignedFile(d.view.path, d.view.method)}><Eye size={16} aria-hidden="true" /></button> : <span className="sd-icon-btn ghost" aria-hidden="true" />}
          </li>
        ))}
      </ul>
      {app.ready && <div className="sd-okchips"><span className="sd-chip sd-chip-green"><Check size={12} aria-hidden="true" /> All {app.total} documents received</span><span className="sd-chip sd-chip-green"><Check size={12} aria-hidden="true" /> Uploaded by the applicant</span></div>}
    </section>
  )
  const fields = !waiting && (
    <div className="sd-fields2">
      <label className="sd-field"><span className="sd-cap">Date hired</span><input type="date" value={date} max={new Date(Date.parse(`${todayMax}T00:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} /></label>
      {!mobile && (
        <label className="sd-field"><span className="sd-cap">Assign branch</span>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        </label>
      )}
    </div>
  )
  const helper = <p className="sd-helper">After you approve, the staff account is activated and the therapist can sign in.</p>
  const footer = asking ? null : waiting ? (
    <footer className="sd-detail-foot">
      <p className="sd-helper">All required documents must be received first.</p>
      <button type="button" className="sd-btn-outline" disabled={busy || remindedRecently} title={remindedRecently ? 'A reminder was sent in the last 24 hours' : undefined} onClick={() => act('remind')}><RefreshCw size={15} aria-hidden="true" />{busyKey === 'remind' ? 'Sending…' : remindedRecently ? 'Reminder sent' : 'Send reminder'}</button>
      <button type="button" className="sd-btn-solid" disabled title="All required documents must be received first">Approve and hire</button>
    </footer>
  ) : (
    <footer className="sd-detail-foot">
      <button type="button" className="sd-btn-orange" disabled={busy} onClick={() => setAsking(true)}><RefreshCw size={15} aria-hidden="true" />{mobile ? 'Request re-upload' : 'Request new upload'}</button>
      {!mobile && helper}
      <button type="button" className="sd-btn-solid" disabled={busy || !dateOk} onClick={approve}><Check size={16} aria-hidden="true" />{busyKey === 'approve' ? 'Approving…' : 'Approve and hire'}</button>
    </footer>
  )

  return (
    <div className={`sd-detail${mobile ? ' mobile' : ''}`}>
      {mobile && (
        <div className="sd-mobile-bar">
          <button type="button" className="sd-icon-btn" onClick={onBack} aria-label="Back to applications"><ArrowLeft size={18} aria-hidden="true" /></button>
          <h3>Application</h3><AppChip app={app} />
        </div>
      )}
      <div className="sd-detail-body">
        <div className="sd-card">
          <header className="sd-detail-head">
            <StaffAvatar name={app.name} size={mobile ? 52 : 56} tone="blue" />
            <div><h3>{app.name}</h3><p>Applied {fmtDay(app.appliedOn)}</p></div>
            {!mobile && <AppChip app={app} />}
          </header>
          <dl className="sd-info-grid">{info.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
        {mobile ? <div className="sd-card">{docs}</div> : <><hr className="sd-hr" />{docs}</>}
        {mobile ? (!waiting && <div className="sd-card"><span className="sd-cap">Date hired</span>{fields}{helper}</div>) : fields}
        {asking && <RequestUploadStep app={app} busy={busyKey === 'request'} error={error} onCancel={() => setAsking(false)} onSend={(type, note) => act('request', { type, note }).then((ok) => ok && setAsking(false))} />}
        {error && !asking && <p className="sd-error" role="alert">{error}</p>}
      </div>
      {footer}
    </div>
  )
}

export function ApplicationsModal({ initialId, branches, onClose, onChanged, toast }) {
  const mobile = useMedia('(max-width: 767px)')
  const [state, setState] = useState({ loading: true, error: '', items: [] })
  const [selected, setSelected] = useState(initialId || null)
  const [showDetail, setShowDetail] = useState(Boolean(initialId))
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const listRef = useRef(null)

  const load = () => {
    setState((s) => ({ ...s, loading: true, error: '' }))
    return authFetch('/api/staff/applications')
      .then((d) => { setState({ loading: false, error: '', items: d.items || [] }); return d.items || [] })
      .catch((err) => { setState({ loading: false, error: err.message || "Couldn't load applications", items: [] }); return [] })
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const ready = useMemo(() => state.items.filter((a) => a.status === 'documents_received'), [state.items])
  const waiting = useMemo(() => state.items.filter((a) => a.status !== 'documents_received'), [state.items])
  const ordered = useMemo(() => [...ready, ...waiting], [ready, waiting])
  const current = ordered.find((a) => a.id === selected) || (mobile ? null : ordered[0]) || null

  const pick = (id) => { setSelected(id); setError(''); setShowDetail(true) }
  const onListKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = ordered.findIndex((a) => a.id === (current?.id))
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) { pick(next.id); setShowDetail(!mobile); requestAnimationFrame(() => listRef.current?.querySelector(`[data-id="${next.id}"]`)?.focus()) }
  }

  const act = async (kind, payload = {}) => {
    if (!current) return false
    setBusyKey(kind); setError('')
    try {
      const base = `/api/staff/applications/${current.id}`
      if (kind === 'approve') await authFetch(`${base}/approve`, { method: 'POST', body: payload })
      else if (kind === 'request') await authFetch(`${base}/request-upload`, { method: 'POST', body: payload })
      else await authFetch(`${base}/remind`, { method: 'POST', body: {} })
      const name = current.name
      const idx = ordered.findIndex((a) => a.id === current.id)
      const items = await load()
      onChanged()
      if (kind === 'approve') {
        toast(`${name} was approved and can now sign in.`)
        const left = [...items.filter((a) => a.status === 'documents_received'), ...items.filter((a) => a.status !== 'documents_received')]
        const next = left.find((a) => a.status === 'documents_received') || left[Math.min(idx, left.length - 1)]
        setSelected(next?.id || null); setShowDetail(Boolean(next) && !mobile)
      } else if (kind === 'request') {
        toast(`Asked ${name.split(' ')[0]} for a new upload.`)
      } else {
        toast(`Reminder sent to ${name.split(' ')[0]}.`)
      }
      return true
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.')
      if (err.status === 409 || err.status === 404) { await load(); onChanged() } // someone else already decided
      return false
    } finally { setBusyKey('') }
  }

  const item = (a) => (
    <li key={a.id}>
      <button type="button" data-id={a.id} className={`sd-app-item${current?.id === a.id && (!mobile || showDetail) ? ' sel' : ''}`} aria-current={current?.id === a.id ? 'true' : undefined} onClick={() => pick(a.id)}>
        <StaffAvatar name={a.name} size={40} tone="blue" />
        <span className="sd-app-who"><strong>{a.name}</strong><span>{a.role}</span></span>
        <AppChip app={a} />
      </button>
    </li>
  )

  const list = (
    <aside className="sd-app-list" ref={listRef} onKeyDown={onListKey} aria-label="Applications">
      {ready.length > 0 && <><h4 className="sd-cap">Ready for decision</h4><ul>{ready.map(item)}</ul></>}
      {waiting.length > 0 && <><h4 className="sd-cap">Waiting for documents</h4><ul>{waiting.map(item)}</ul></>}
    </aside>
  )

  let body
  if (state.loading && !state.items.length) body = <div className="sd-modal-state" aria-busy="true"><div className="sd-skel sd-skel-row" /><div className="sd-skel sd-skel-row" /><div className="sd-skel sd-skel-row" /></div>
  else if (state.error) body = <div className="sd-modal-state"><p>{state.error}</p><button type="button" className="sd-btn-solid" onClick={load}>Retry</button></div>
  else if (!ordered.length) {
    body = (
      <div className="sd-modal-state pao">
        <PaoPanda name="look-right" height={110} />
        <h3>No applications to review</h3><p>New applicants will show up here once they upload their documents.</p>
        <button type="button" className="sd-btn-solid" onClick={onClose}>Close</button>
      </div>
    )
  } else if (mobile) {
    body = showDetail && current
      ? <Detail app={current} branches={branches} mobile onBack={() => setShowDetail(false)} act={act} busyKey={busyKey} error={error} />
      : <div className="sd-app-list-wrap">{list}</div>
  } else {
    body = <div className="sd-split">{list}{current && <Detail app={current} branches={branches} act={act} busyKey={busyKey} error={error} />}</div>
  }

  const hideHead = mobile && showDetail && current && ordered.length > 0
  return (
    <Modal label="Staff applications" onClose={onClose} locked={Boolean(busyKey)} className="sd-apps-modal">
      {!hideHead && (
        <header className="sd-modal-head">
          <h2>Staff applications</h2>
          {ready.length > 0 && <span className="sd-chip sd-chip-orange">{ready.length} ready for decision</span>}
          <button type="button" className="sd-icon-btn round" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </header>
      )}
      {body}
    </Modal>
  )
}
