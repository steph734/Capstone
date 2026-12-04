// Add New Staff, step 3 "Documents" (Owner side). The new hire uploads their own documents:
//   before sending  -> the 4 documents "Not uploaded yet" + "Send login to employee" card
//   after sending   -> orange "Waiting for <name> to upload" banner, Resend login
//   all received    -> green "All 4 documents received" banner, View each file, Ask for a new upload
// Data: GET /api/owner/staff/:id/documents (polled while waiting). See api/_lib/routes/staff-onboarding.js.
import { useEffect, useState } from 'react'
import { apiGet, apiPost, openSignedFile } from '../../utils/api'
import { uploadDocument, formatBytes, DOC_ACCEPT } from '../../utils/docUpload'
import './StaffDocumentsStep.css'

const POLL_MS = 10000

export const ONBOARDING_CHIPS = {
  invited: { label: 'Invited', tone: 'orange' },
  uploading: { label: 'Uploading', tone: 'blue' },
  documents_received: { label: 'Documents received', tone: 'green' },
  needs_reupload: { label: 'Needs new upload', tone: 'orange' },
  active: { label: 'Active', tone: 'teal' },
}

const DOCS = [
  { type: 'ptr', label: 'Professional License (PTR)', tint: '#e6f3ee', color: '#2f6b57', icon: 'file' },
  { type: 'prc', label: 'PRC License', tint: '#fde8ef', color: '#c2185b', icon: 'award' },
  { type: 'diploma', label: 'Diploma / Certificate', tint: '#fff3d6', color: '#b7791f', icon: 'cap' },
  { type: 'valid_id', label: 'Valid ID', tint: '#e6eefc', color: '#2b59c3', icon: 'id' },
]

function Icon({ name, size = 18 }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'file': return <svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
    case 'award': return <svg {...p}><circle cx="12" cy="8" r="6" /><path d="M15.5 13 17 22l-5-3-5 3 1.5-9" /></svg>
    case 'cap': return <svg {...p}><path d="M22 10 12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></svg>
    case 'id': return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2" /><path d="M14 10h4M14 14h4" /></svg>
    case 'mail': return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
    case 'send': return <svg {...p}><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4z" /></svg>
    case 'check': return <svg {...p}><polyline points="20 6 9 17 4 12" /></svg>
    case 'clock': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    case 'refresh': return <svg {...p}><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" /><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" /><path d="M21 3v5h-5M3 21v-5h5" /></svg>
    case 'eye': return <svg {...p}><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></svg>
    case 'upload': return <svg {...p}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></svg>
    case 'alert': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>
    default: return null
  }
}

const time = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const dayTime = (d) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// Which of the three screens to show.
export function documentsPhase(view) {
  if (!view?.invite && !view?.documents?.some((d) => d.status !== 'missing')) return 'send'
  if (view.ready && view.onboarding_status === 'documents_received') return 'received'
  return 'waiting'
}

// The short line in the wizard footer, next to the disabled / enabled Next button.
export function documentsHint(view, firstName) {
  const phase = documentsPhase(view)
  if (phase === 'received') return { tone: 'ok', text: 'Ready for review' }
  if (phase === 'waiting') return { tone: 'info', text: 'You can close this window. We will notify you when the documents arrive.' }
  return { tone: 'info', text: `Next unlocks after ${firstName || 'they'} ${firstName ? 'uploads' : 'upload'} all 4 documents.` }
}

export default function StaffDocumentsStep({ staffId, view, onView, firstName, defaultEmail, role, branch, onSendLogin }) {
  const name = firstName || 'the new hire'
  const phase = documentsPhase(view)
  const [email, setEmail] = useState(defaultEmail || '')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [askOpen, setAskOpen] = useState(false)
  const [behalf, setBehalf] = useState(false)

  useEffect(() => { if (!view?.invite) setEmail(defaultEmail || '') }, [defaultEmail]) // eslint-disable-line react-hooks/exhaustive-deps

  // While waiting, check every few seconds so "Documents received" appears without a reload.
  useEffect(() => {
    if (!staffId || phase === 'received' || phase === 'send') return undefined
    let stop = false
    const t = setInterval(() => {
      apiGet(`/api/owner/staff/${staffId}/documents`).then((v) => { if (!stop) onView(v) }).catch(() => {})
    }, POLL_MS)
    return () => { stop = true; clearInterval(t) }
  }, [staffId, phase]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key, fn) => {
    setBusy(key); setError(''); setNotice('')
    try { await fn() } catch (err) { setError(err.message || 'Something went wrong. Please try again.') } finally { setBusy('') }
  }

  const send = () => run('send', async () => {
    const e = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address.')
    await onSendLogin(e)
  })
  const resend = () => run('resend', async () => {
    onView(await apiPost(`/api/owner/staff/${staffId}/invite`, {}))
    setNotice('A new sign-in link was sent. The older link no longer works.')
  })
  const uploadBehalf = (type, file) => run(`up-${type}`, async () => {
    onView(await uploadDocument(`/api/owner/staff/${staffId}/documents/${type}`, file))
  })

  const docs = DOCS.map((d) => ({ ...d, ...(view?.documents?.find((x) => x.type === d.type) || { status: 'missing' }) }))
  const inv = view?.invite

  const rowStatus = (d) => {
    if (phase === 'send') return <span className="sds-chip sds-chip-muted">Not uploaded yet</span>
    if (d.status === 'replace_requested') return <span className="sds-chip sds-chip-orange"><Icon name="refresh" size={13} />New upload requested</span>
    if (d.status === 'uploaded' && (phase === 'received' || view?.onboarding_status === 'needs_reupload' || d.uploaded_by_owner)) {
      return (
        <>
          <span className="sds-chip sds-chip-green"><Icon name="check" size={13} />Uploaded</span>
          <button type="button" className="sds-btn-ghost sds-btn-sm" onClick={() => openSignedFile(`/api/owner/staff/${staffId}/documents/${d.type}/view`, 'POST')}>
            <Icon name="eye" size={15} /> View
          </button>
        </>
      )
    }
    return <span className="sds-chip sds-chip-orange"><Icon name="clock" size={13} />Waiting for {name}</span>
  }

  const list = (
    <div className="sds-list">
      {docs.map((d) => (
        <div key={d.type} className="sds-row">
          <span className="sds-row-icon" style={{ background: d.tint, color: d.color }}><Icon name={d.icon} size={20} /></span>
          <div className="sds-row-text">
            <div className="sds-row-title">{d.label} <span className="sds-req">*</span></div>
            <div className="sds-row-sub">
              {d.status === 'replace_requested' && d.replace_reason
                ? `Asked for a new upload: ${d.replace_reason}`
                : d.file_name && phase !== 'send' && d.status === 'uploaded' && phase === 'received'
                  ? `${d.file_name} · ${formatBytes(d.size)}`
                  : 'PDF, JPG, PNG · max 5MB'}
            </div>
          </div>
          <div className="sds-row-actions">
            {rowStatus(d)}
            {behalf && staffId && (
              <label className={`sds-btn-ghost sds-btn-sm ${busy === `up-${d.type}` ? 'is-busy' : ''}`}>
                <Icon name="upload" size={14} /> {busy === `up-${d.type}` ? 'Uploading…' : d.status === 'missing' ? 'Upload' : 'Replace'}
                <input type="file" hidden accept={DOC_ACCEPT} disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadBehalf(d.type, f) }} />
              </label>
            )}
          </div>
        </div>
      ))}
    </div>
  )

  const behalfLink = staffId && phase !== 'received' && (
    <button type="button" className="sds-link" onClick={() => setBehalf((v) => !v)}>
      {behalf ? 'Done uploading on their behalf' : 'Upload on their behalf'}
    </button>
  )

  return (
    <div className="sds">
      <h4 className="sds-title">Documents</h4>

      {phase === 'send' && (
        <>
          <p className="sds-lead">{firstName || 'The new hire'} uploads the documents directly. Send a secure login and the upload window opens the first time they sign in.</p>
          <div className="sds-grid">
            <div>
              <div className="sds-eyebrow">Documents {firstName || 'they'} will upload</div>
              {list}
            </div>
            <div className="sds-send-card">
              <span className="sds-send-icon"><Icon name="mail" size={22} /></span>
              <h5>Send login to employee</h5>
              <p>We email a secure sign-in link. A new password is set on first login.</p>
              <label className="sds-eyebrow" htmlFor="sds-email">Send to</label>
              <div className="sds-email">
                <Icon name="mail" size={16} />
                <input id="sds-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!busy} />
              </div>
              <ul className="sds-checks">
                <li><Icon name="check" size={15} />One-time sign-in link, expires in 48 hours</li>
                <li><Icon name="check" size={15} />Temporary password is never shown to you</li>
                <li><Icon name="check" size={15} />Role: {role || 'Therapist'}{branch ? ` · Branch: ${branch}` : ''}</li>
              </ul>
              <button type="button" className="sds-btn-primary" onClick={send} disabled={!!busy}>
                <Icon name="send" size={17} /> {busy === 'send' ? 'Sending…' : 'Send login and request documents'}
              </button>
            </div>
          </div>
        </>
      )}

      {phase !== 'send' && (
        <>
          <p className="sds-lead">{firstName || 'The new hire'} uploads these directly. You review them before the final step.</p>

          {phase === 'waiting' && (
            <div className="sds-banner sds-banner-orange">
              <span className="sds-banner-icon"><Icon name="clock" size={22} /></span>
              <div className="sds-banner-text">
                <strong>{view?.onboarding_status === 'needs_reupload' ? `Waiting for ${name} to upload a new file` : `Waiting for ${name} to upload`}</strong>
                {inv ? (
                  <span>
                    Login sent to {inv.email} at {time(inv.sent_at)}.{' '}
                    {inv.expired && !view.first_signed_in_at
                      ? <>The link expired {dayTime(inv.expires_at)}. Resend a new one.</>
                      : <>Link expires {dayTime(inv.expires_at)}. </>}
                    {!inv.expired && (view.first_signed_in_at ? `Signed in ${dayTime(view.first_signed_in_at)}.` : 'Not signed in yet.')}
                  </span>
                ) : <span>Documents were uploaded on their behalf. Send a login so {name} can sign in.</span>}
              </div>
              <button type="button" className="sds-btn-ghost" onClick={resend} disabled={!!busy}>
                <Icon name="refresh" size={16} /> {busy === 'resend' ? 'Sending…' : inv ? 'Resend login' : 'Send login'}
              </button>
            </div>
          )}

          {phase === 'received' && (
            <div className="sds-banner sds-banner-green">
              <span className="sds-banner-icon"><Icon name="check" size={22} /></span>
              <div className="sds-banner-text">
                <strong>All 4 documents received</strong>
                <span>{view.submitted_at ? `Uploaded ${dayTime(view.submitted_at)}. ` : ''}Check each file, then continue.</span>
              </div>
              <button type="button" className="sds-btn-ghost" onClick={() => setAskOpen(true)} disabled={!!busy}>Ask for a new upload</button>
            </div>
          )}

          {list}
        </>
      )}

      <div className="sds-foot-links">{behalfLink}{behalf && <span className="sds-note">Uploads made here are recorded in the audit log.</span>}</div>
      {notice && <p className="sds-notice">{notice}</p>}
      {error && <p className="sds-error" role="alert">{error}</p>}

      {askOpen && (
        <AskReplaceDialog
          docs={docs.filter((d) => d.status === 'uploaded')}
          name={name}
          onClose={() => setAskOpen(false)}
          onSubmit={async (type, reason) => {
            onView(await apiPost(`/api/owner/staff/${staffId}/documents/${type}/request-replace`, { reason }))
            setAskOpen(false)
            setNotice(`${name} was asked for a new upload. Next unlocks again when it arrives.`)
          }}
        />
      )}
    </div>
  )
}

function AskReplaceDialog({ docs, name, onClose, onSubmit }) {
  const [type, setType] = useState(docs[0]?.type || '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    setBusy(true); setError('')
    try { await onSubmit(type, reason.trim()) } catch (err) { setError(err.message || 'Could not send the request.') } finally { setBusy(false) }
  }
  return (
    <div className="sds-dialog-backdrop" onClick={() => !busy && onClose()}>
      <div className="sds-dialog" role="dialog" aria-modal="true" aria-labelledby="sds-ask-title" onClick={(e) => e.stopPropagation()}>
        <h5 id="sds-ask-title">Ask for a new upload</h5>
        <p>{name} gets an email and the upload window opens for this file only.</p>
        <label className="sds-eyebrow" htmlFor="sds-ask-doc">Document</label>
        <select id="sds-ask-doc" className="sds-input" value={type} onChange={(e) => setType(e.target.value)} disabled={busy}>
          {docs.map((d) => <option key={d.type} value={d.type}>{d.label}</option>)}
        </select>
        <label className="sds-eyebrow" htmlFor="sds-ask-reason">Reason</label>
        <textarea id="sds-ask-reason" className="sds-input" rows={3} maxLength={300} placeholder="e.g. The photo is blurry, please upload a clearer copy." value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} />
        {error && <p className="sds-error" role="alert">{error}</p>}
        <div className="sds-dialog-actions">
          <button type="button" className="sds-btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="sds-btn-primary sds-btn-inline" onClick={submit} disabled={busy || !type || !reason.trim()}>{busy ? 'Sending…' : 'Send request'}</button>
        </div>
      </div>
    </div>
  )
}
