// Add New Staff, step 3 "Documents" (Owner side). The new hire uploads their own documents:
//   before sending  -> the 4 documents "Not uploaded yet" + "Send login to employee" card
//   after sending   -> orange "Waiting for <name> to upload" banner, Resend login
//   all received    -> green "All 4 documents received" banner, View each file, Ask for a new upload
// Data: GET /api/owner/staff/:id/documents (polled while waiting). See api/_lib/routes/staff-onboarding.js.
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiDelete, apiGet, apiPost, openSignedFile } from '../../utils/api'
import { uploadDocument, uploadWithProgress, formatBytes, DOC_ACCEPT } from '../../utils/docUpload'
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
    case 'trash': return <svg {...p}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5" /></svg>
    case 'alert': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>
    default: return null
  }
}

const time = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const dayTime = (d) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// Files the Owner uploads before the staff record exists ("I will upload them"). Kept on the server as drafts.
// row: { doc: { name, size } | null, pct: number | null, error: string, pending: File | null }
export function useDraftDocs(draftId, branchId) {
  const [rows, setRows] = useState({})
  const controllers = useRef({})
  const base = `/api/owner/staff-drafts/${draftId}`
  const patch = (type, next) => setRows((r) => ({ ...r, [type]: { doc: null, pct: null, error: '', pending: null, ...r[type], ...next } }))

  const upload = useCallback(async (type, file) => {
    if (!file) return
    controllers.current[type]?.abort()
    const ctl = new AbortController()
    controllers.current[type] = ctl
    patch(type, { pct: 0, error: '', pending: file })
    try {
      const out = await uploadWithProgress(`${base}/documents/${type}?branchId=${encodeURIComponent(branchId)}`, file, { signal: ctl.signal, onProgress: (pct) => { if (controllers.current[type] === ctl) patch(type, { pct }) } })
      if (controllers.current[type] === ctl) patch(type, { doc: { name: out.document.file_name, size: out.document.size }, pct: null, pending: null })
    } catch (err) {
      if (controllers.current[type] !== ctl) return
      patch(type, err.name === 'AbortError' ? { pct: null, pending: null } : { pct: null, error: err.message || 'Upload failed.' })
    }
  }, [base, branchId])

  const cancel = (type) => controllers.current[type]?.abort()
  const remove = async (type) => {
    await apiDelete(`${base}/documents/${type}`)
    patch(type, { doc: null, pct: null, error: '', pending: null })
  }
  const discard = async () => {
    Object.values(controllers.current).forEach((c) => c.abort())
    controllers.current = {}
    await apiDelete(base).catch(() => {}) // anything left is deleted by the server after 24 hours
    setRows({})
  }
  const count = DOCS.filter((d) => rows[d.type]?.doc).length
  return { rows, count, upload, cancel, remove, discard, draftId, ready: Boolean(branchId), viewPath: (type) => `${base}/documents/${type}/view` }
}

// Which of the three screens to show.
export function documentsPhase(view) {
  if (!view?.invite && !view?.documents?.some((d) => d.status !== 'missing')) return 'send'
  if (view.ready && view.onboarding_status === 'documents_received') return 'received'
  return 'waiting'
}

// The short line in the wizard footer, next to the disabled / enabled Next button.
export function documentsHint(view, firstName, ownerCount = null) {
  if (ownerCount !== null) {
    return ownerCount === DOCS.length
      ? { tone: 'ok', text: 'All 4 documents uploaded. You can continue.' }
      : { tone: 'info', text: `Next unlocks after all 4 documents are uploaded (${ownerCount} of 4).` }
  }
  const phase = documentsPhase(view)
  if (phase === 'received') return { tone: 'ok', text: 'Ready for review' }
  if (phase === 'waiting') return { tone: 'info', text: 'You can close this window. We will notify you when the documents arrive.' }
  return { tone: 'info', text: `Next unlocks after ${firstName || 'they'} ${firstName ? 'uploads' : 'upload'} all 4 documents.` }
}

export default function StaffDocumentsStep({ staffId, view, onView, firstName, defaultEmail, role, branch, onSendLogin, docsBy = 'employee', onDocsBy, drafts }) {
  const [keepAsk, setKeepAsk] = useState(false)
  const [removing, setRemoving] = useState(null) // the draft type waiting for "Delete?"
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

  // Send / Resend go through a confirmation, then a success screen.
  const [confirm, setConfirm] = useState(null) // null | 'send' | 'resend'
  const [sent, setSent] = useState(null) // { email, expiresAt, resent }
  const askSend = () => {
    setError(''); setNotice('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a valid email address.'); return }
    setConfirm('send')
  }
  // Switching to "they upload them" with files already here asks whether to keep them.
  const pickEmployee = () => { if (docsBy !== 'employee') { if (drafts?.count) setKeepAsk(true); else onDocsBy('employee') } }
  const askResend = () => { setError(''); setNotice(''); setConfirm('resend') }
  const doConfirmed = async () => {
    const resent = confirm === 'resend'
    let v
    if (resent) { v = await apiPost(`/api/owner/staff/${staffId}/invite`, {}); onView(v) } else v = await onSendLogin(email.trim())
    setConfirm(null)
    setSent({ email: v?.invite?.email || email.trim(), expiresAt: v?.invite?.expires_at || null, resent })
  }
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

  // Uploading for an existing record happens on the staff profile (Documents tab), not here.
  const behalfLink = false && staffId && phase !== 'received' && (
    <button type="button" className="sds-link" onClick={() => setBehalf((v) => !v)}>
      {behalf ? 'Done uploading on their behalf' : 'Upload on their behalf'}
    </button>
  )

  return (
    <div className="sds">
      {phase !== 'send' && <h4 className="sds-title">Documents</h4>}

      {phase === 'send' && (
        <>
          {!staffId && onDocsBy && (
            <>
              <div className="sds-eyebrow" id="sds-who">Who uploads the documents?</div>
              <div className="sds-who" role="radiogroup" aria-labelledby="sds-who">
                <WhoCard on={docsBy === 'employee'} icon="mail" title={`${firstName || 'The new hire'} uploads them`} text="We email the login and a document request." onClick={pickEmployee} />
                <WhoCard on={docsBy === 'owner'} icon="upload" title="I will upload them" text={`Upload here now. ${firstName || 'They'} only get${firstName ? 's' : ''} the login.`} onClick={() => onDocsBy('owner')} />
              </div>
            </>
          )}
          <div className="sds-grid sds-grid-docs">
            <div>
              <div className="sds-eyebrow">Required documents</div>
              {docsBy === 'owner' ? (
                <div className="sds-list">
                  {DOCS.map((d) => <DraftRow key={d.type} doc={d} row={drafts.rows[d.type]} drafts={drafts} onDelete={() => setRemoving(d)} />)}
                </div>
              ) : (
                <div className="sds-list">
                  {DOCS.map((d) => {
                    const kept = drafts?.rows[d.type]?.doc
                    return (
                      <div key={d.type} className={`sds-row${kept ? ' done' : ''}`}>
                        <span className="sds-row-icon" style={{ background: d.tint, color: d.color }}><Icon name="file" size={20} /></span>
                        <div className="sds-row-text">
                          <div className="sds-row-title">{d.label} <span className="sds-req">*</span></div>
                          <div className="sds-row-sub">{kept ? `${kept.name} · ${formatBytes(kept.size)} · Uploaded by you` : 'PDF, JPG, PNG · max 5MB'}</div>
                        </div>
                        <div className="sds-row-actions">{kept ? <span className="sds-chip sds-chip-green">Uploaded</span> : <span className="sds-chip sds-chip-muted">Not uploaded yet</span>}</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="sds-send-card">
              {docsBy === 'owner' && (
                <div className="sds-count">
                  <div><strong>Documents uploaded</strong><strong>{drafts.count} of 4</strong></div>
                  <div className="sds-bar" role="progressbar" aria-valuemin={0} aria-valuemax={4} aria-valuenow={drafts.count}><span style={{ width: `${(drafts.count / 4) * 100}%` }} /></div>
                </div>
              )}
              <span className="sds-send-icon"><Icon name="mail" size={22} /></span>
              <h5>{docsBy === 'owner' ? `What ${name} receives` : 'Send login to employee'}</h5>
              <p>{docsBy === 'owner'
                ? 'Only the login email with a temporary password. No document request, because you uploaded them.'
                : 'We email their login email, a temporary password and a request to upload their documents.'}</p>
              <label className="sds-eyebrow" htmlFor="sds-email">Send to</label>
              <div className="sds-email">
                <Icon name="mail" size={16} />
                <input id="sds-email" type="email" value={docsBy === 'owner' ? defaultEmail || '' : email} readOnly={docsBy === 'owner'} onChange={(e) => setEmail(e.target.value)} disabled={!!busy} />
              </div>
              <ul className="sds-checks">
                {docsBy === 'owner' && <li><Icon name="check" size={15} />Sent when you press Add staff on the last step</li>}
                <li><Icon name="check" size={15} />Temporary password and sign-in link expire in 48 hours</li>
                <li><Icon name="check" size={15} />The temporary password is never shown to you</li>
                <li><Icon name="check" size={15} />Role: {role || 'Therapist'}{branch ? ` · Branch: ${branch}` : ''}</li>
              </ul>
              {docsBy !== 'owner' && (
                <button type="button" className="sds-btn-primary" onClick={askSend} disabled={!!busy}>
                  <Icon name="send" size={17} /> Send login and request documents
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {keepAsk && (
        <SmallDialog title="Keep the documents you uploaded?" text={`${firstName || 'The new hire'} will only be asked for the missing ones.`} onClose={() => setKeepAsk(false)}
          actions={[
            { label: 'Remove them', onClick: async () => { await drafts.discard(); onDocsBy('employee'); setKeepAsk(false) } },
            { label: 'Keep them', primary: true, onClick: () => { onDocsBy('employee'); setKeepAsk(false) } },
          ]} />
      )}
      {removing && (
        <SmallDialog title={`Delete ${removing.label}?`} text="The uploaded file is removed. You can upload another one." onClose={() => setRemoving(null)}
          actions={[
            { label: 'Cancel', onClick: () => setRemoving(null) },
            { label: 'Delete', danger: true, onClick: async () => { await drafts.remove(removing.type); setRemoving(null) } },
          ]} />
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
              <button type="button" className="sds-btn-ghost" onClick={askResend} disabled={!!busy}>
                <Icon name="refresh" size={16} /> {inv ? 'Resend login' : 'Send login'}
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

      {confirm && (
        <ConfirmSendDialog
          resend={confirm === 'resend' && !!inv}
          name={name}
          email={confirm === 'resend' ? inv?.email || email.trim() : email.trim()}
          role={role}
          branch={branch}
          onCancel={() => setConfirm(null)}
          onConfirm={doConfirmed}
        />
      )}
      {sent && <SentDialog {...sent} name={name} onClose={() => setSent(null)} />}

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

// "Send login and request documents?" — shows exactly who gets what before the email goes out.
function ConfirmSendDialog({ resend, name, email, role, branch, onCancel, onConfirm }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await onConfirm() } catch (err) { setError(err.message || 'Could not send the email. Please try again.'); setBusy(false) }
  }
  return (
    <div className="sds-dialog-backdrop" onClick={() => !busy && onCancel()}>
      <div className="sds-dialog sds-dialog-center" role="dialog" aria-modal="true" aria-labelledby="sds-confirm-title" onClick={(e) => e.stopPropagation()}>
        <span className="sds-dialog-badge"><Icon name="mail" size={26} /></span>
        <h5 id="sds-confirm-title">{resend ? 'Resend the sign-in link?' : 'Send login and request documents?'}</h5>
        <p>{resend
          ? `${name} gets a new email. If no password has been chosen yet, it has a new temporary password. The earlier link and temporary password stop working right away.`
          : `${name} gets an email with their login email and a temporary password, then sets a new password and uploads 4 documents.`}</p>
        <div className="sds-summary">
          <div><span>Send to</span><strong>{email}</strong></div>
          <div><span>Role</span><strong>{role || 'Therapist'}</strong></div>
          {branch && <div><span>Branch</span><strong>{branch}</strong></div>}
          <div><span>Includes</span><strong>Temporary password (not shown to you)</strong></div>
          <div><span>Expires</span><strong>48 hours after sending</strong></div>
        </div>
        {!resend && <p className="sds-small">Check the email address: it is the account's sign-in email. It can only be changed before they sign in.</p>}
        {error && <p className="sds-error" role="alert">{error}</p>}
        <div className="sds-dialog-actions">
          <button type="button" className="sds-btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="sds-btn-primary sds-btn-inline" onClick={go} disabled={busy}>
            <Icon name="send" size={16} /> {busy ? 'Sending…' : resend ? 'Resend link' : 'Send login'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Shown once the email is on its way.
function SentDialog({ email, expiresAt, resent, name, onClose }) {
  return (
    <div className="sds-dialog-backdrop" onClick={onClose}>
      <div className="sds-dialog sds-dialog-center" role="dialog" aria-modal="true" aria-labelledby="sds-sent-title" onClick={(e) => e.stopPropagation()}>
        <span className="sds-dialog-badge sds-dialog-badge-ok"><Icon name="check" size={28} /></span>
        <h5 id="sds-sent-title">{resent ? 'New link sent' : 'Login sent'}</h5>
        <p>We emailed the login details to <strong>{email}</strong>.{expiresAt ? ` They expire ${dayTime(expiresAt)}.` : ''}{resent ? ' The earlier link and temporary password no longer work.' : ''}</p>
        <ul className="sds-checks sds-checks-left">
          <li><Icon name="check" size={15} />{name.charAt(0).toUpperCase() + name.slice(1)} signs in with the temporary password, then sets a new one</li>
          <li><Icon name="check" size={15} />Then uploads PTR, PRC license, diploma and valid ID</li>
          <li><Icon name="check" size={15} />You get a notification and an email when all 4 arrive</li>
        </ul>
        <p className="sds-small">You can close the Add New Staff window. They stay under "For Review", and Continue brings you back here.</p>
        <div className="sds-dialog-actions sds-dialog-actions-center">
          <button type="button" className="sds-btn-primary sds-btn-inline" onClick={onClose} autoFocus>Got it</button>
        </div>
      </div>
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

function WhoCard({ on, icon, title, text, onClick }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`sds-who-card${on ? ' on' : ''}`} onClick={onClick}>
      <span className="sds-who-icon"><Icon name={icon} size={20} /></span>
      <span className="sds-who-text"><strong>{title}</strong><span>{text}</span></span>
      <span className="sds-radio" aria-hidden="true" />
    </button>
  )
}

// One required document in "I will upload them": Upload / drop, progress with Cancel, Uploaded, or an error with Retry.
function DraftRow({ doc, row, drafts, onDelete }) {
  const [over, setOver] = useState(false)
  const uploading = row?.pct !== null && row?.pct !== undefined
  const has = row?.doc
  const error = row?.error
  const pick = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) drafts.upload(doc.type, f) }
  const picker = (label, icon, cls) => (
    <label className={`sds-btn-ghost sds-btn-sm sds-pick ${cls || ''}${drafts.ready ? '' : ' is-busy'}`}>
      {icon && <Icon name="upload" size={15} />}{label}
      <input type="file" className="sds-file" accept={DOC_ACCEPT} disabled={!drafts.ready} aria-label={`${label} ${doc.label}`} onChange={pick} />
    </label>
  )
  return (
    <div
      className={`sds-row${has && !uploading ? ' done' : ''}${error ? ' bad' : ''}${over ? ' over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (drafts.ready) drafts.upload(doc.type, e.dataTransfer.files?.[0]) }}
    >
      <span className="sds-row-icon" style={{ background: doc.tint, color: doc.color }}><Icon name="file" size={20} /></span>
      <div className="sds-row-text">
        <div className="sds-row-title">{doc.label} <span className="sds-req">*</span></div>
        {uploading ? (
          <>
            <div className="sds-progress"><div className="sds-bar" role="progressbar" aria-valuenow={row.pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${row.pct}%` }} /></div><b>{row.pct}%</b></div>
            <div className="sds-row-sub">{row.pending?.name} · {formatBytes(row.pending?.size)}</div>
          </>
        ) : (
          <>
            <div className="sds-row-sub">{has ? `${has.name} · ${formatBytes(has.size)} · Uploaded by you` : 'PDF, JPG, PNG · max 5MB'}</div>
            {error && <div className="sds-row-err" role="alert">{error}</div>}
          </>
        )}
      </div>
      <div className="sds-row-actions">
        {uploading && <button type="button" className="sds-btn-ghost sds-btn-sm" onClick={() => drafts.cancel(doc.type)}>Cancel</button>}
        {!uploading && error && row.pending && <button type="button" className="sds-btn-ghost sds-btn-sm" onClick={() => drafts.upload(doc.type, row.pending)}><Icon name="refresh" size={14} />Retry</button>}
        {!uploading && has && (
          <>
            <span className="sds-chip sds-chip-green">Uploaded</span>
            <button type="button" className="sds-btn-ghost sds-btn-sm" onClick={() => openSignedFile(drafts.viewPath(doc.type), 'POST')}><Icon name="eye" size={15} />View</button>
            {picker('Replace', false)}
            <button type="button" className="sds-btn-ghost sds-btn-sm sds-del" aria-label={`Delete ${doc.label}`} onClick={onDelete}><Icon name="trash" size={15} /></button>
          </>
        )}
        {!uploading && !has && picker(error ? 'Choose another' : 'Upload', true)}
      </div>
    </div>
  )
}

function SmallDialog({ title, text, actions, onClose }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn) => {
    setBusy(true); setError('')
    try { await fn() } catch (err) { setError(err.message || 'Something went wrong.') } finally { setBusy(false) }
  }
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="sds-dialog-backdrop" onClick={() => !busy && onClose()}>
      <div className="sds-dialog" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h5>{title}</h5>
        <p>{text}</p>
        {error && <p className="sds-error" role="alert">{error}</p>}
        <div className="sds-dialog-actions">
          {actions.map((a) => (
            <button key={a.label} type="button" autoFocus={a.primary} className={a.primary ? 'sds-btn-primary sds-btn-inline' : `sds-btn-ghost${a.danger ? ' sds-del' : ''}`} onClick={() => run(a.onClick)} disabled={busy}>{a.label}</button>
          ))}
        </div>
      </div>
    </div>
  )
}
