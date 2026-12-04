// First sign-in for a new hire added with "Add New Staff" (mockup 358): Set new password -> Upload documents -> Done.
// Until the Owner finishes "Review & add" this modal is the only thing the account can reach (the API refuses every
// other route with ONBOARDING_REQUIRED). It cannot be dismissed: the X signs out.
// API: GET /api/me/onboarding, POST /api/me/onboarding/password, POST /api/me/documents/:type, POST /api/me/documents/submit.
import { useCallback, useEffect, useState } from 'react'
import { authFetch } from '../utils/session'
import { sha256Hex } from '../utils/hash'
import { uploadDocument, formatBytes, DOC_ACCEPT } from '../utils/docUpload'
import './TherapistSetupModal.css'

const STEPS = ['Set new password', 'Upload documents', 'Done']
const DOCS = {
  ptr: { tint: '#e6f3ee', color: '#2f6b57', icon: 'file' },
  prc: { tint: '#fde8ef', color: '#c2185b', icon: 'award' },
  diploma: { tint: '#fff3d6', color: '#b7791f', icon: 'cap' },
  valid_id: { tint: '#e6eefc', color: '#2b59c3', icon: 'id' },
}

function Icon({ name, size = 18 }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'people': return <svg {...p}><circle cx="9" cy="8" r="3" /><circle cx="17" cy="8" r="3" /><path d="M3 20c0-3 3-5 6-5s6 2 6 5M15 15c3 0 6 2 6 5" /></svg>
    case 'file': return <svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
    case 'award': return <svg {...p}><circle cx="12" cy="8" r="6" /><path d="M15.5 13 17 22l-5-3-5 3 1.5-9" /></svg>
    case 'cap': return <svg {...p}><path d="M22 10 12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></svg>
    case 'id': return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2" /><path d="M14 10h4M14 14h4" /></svg>
    case 'check': return <svg {...p}><polyline points="20 6 9 17 4 12" /></svg>
    case 'upload': return <svg {...p}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></svg>
    case 'info': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
    case 'x': return <svg {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>
    default: return null
  }
}

function Stepper({ current }) {
  return (
    <div className="tsm-steps">
      {STEPS.map((label, i) => (
        <div key={label} className={`tsm-step ${i === current ? 'active' : ''} ${i < current ? 'done' : ''}`}>
          {i > 0 && <span className={`tsm-step-line ${i <= current ? 'done' : ''}`} />}
          <span className="tsm-step-num">{i < current ? <Icon name="check" size={14} /> : i + 1}</span>
          <span className="tsm-step-label">{label}</span>
        </div>
      ))}
    </div>
  )
}

function PasswordStep({ first, onDone }) {
  const [pw, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rules = [
    { ok: pw.length >= 8, text: 'At least 8 characters' },
    { ok: /[0-9]/.test(pw) || /[^A-Za-z0-9]/.test(pw), text: 'A number or a symbol' },
    { ok: pw.length > 0 && pw === confirm, text: 'Both passwords match' },
  ]
  const valid = rules.every((r) => r.ok)
  const submit = async (e) => {
    e.preventDefault()
    if (!valid) return
    setBusy(true); setError('')
    try {
      // Hashed in the browser before it is sent, like every password in this app.
      await authFetch('/api/me/onboarding/password', { method: 'POST', body: { password: await sha256Hex(pw) } })
      onDone()
    } catch (err) { setError(err.message || 'Could not save your password.') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="tsm-body">
      <div className="tsm-hero">
        <div className="tsm-hero-text">
          <h3>Welcome, {first}. Set your new password</h3>
          <p>Choose a password only you know. You will use it with your email the next time you sign in.</p>
        </div>
        <img className="tsm-pao" src="/pao.png" alt="Pao the panda" />
      </div>
      <label className="tsm-label" htmlFor="tsm-pw">New password</label>
      <input id="tsm-pw" className="tsm-input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} disabled={busy} autoFocus />
      <label className="tsm-label" htmlFor="tsm-pw2">Confirm password</label>
      <input id="tsm-pw2" className="tsm-input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={busy} />
      <ul className="tsm-rules">
        {rules.map((r) => <li key={r.text} className={r.ok ? 'ok' : ''}><Icon name="check" size={14} />{r.text}</li>)}
      </ul>
      {error && <p className="tsm-error" role="alert">{error}</p>}
      <div className="tsm-foot">
        <span />
        <button type="submit" className="tsm-btn-primary" disabled={!valid || busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
      </div>
    </form>
  )
}

function DocumentsStep({ data, first, onChange, onSent, onLater }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const docs = data.documents || []
  const done = docs.filter((d) => d.status === 'uploaded').length
  const replaceOnly = data.replace_only
  const canSend = done === docs.length && docs.length === 4

  const pick = async (type, file) => {
    setBusy(type); setError('')
    try { onChange((await uploadDocument(`/api/me/documents/${type}`, file)).documents) } catch (err) { setError(err.message) } finally { setBusy('') }
  }
  const send = async () => {
    setBusy('send'); setError('')
    try { await authFetch('/api/me/documents/submit', { method: 'POST', body: {} }); onSent() } catch (err) { setError(err.message || 'Could not send your documents.') } finally { setBusy('') }
  }

  return (
    <div className="tsm-body">
      <div className="tsm-hero">
        <div className="tsm-hero-text">
          <h3>{replaceOnly ? `Welcome back, ${first}. One file needs a new upload` : `Welcome, ${first}. Upload your documents`}</h3>
          <p>{data.owner_name}{data.branch ? ` at ${data.branch}` : ''} needs these before you can start. Your files are private and only the owner can open them.</p>
          <div className="tsm-progress">
            <div className="tsm-progress-bar"><span style={{ width: `${(done / 4) * 100}%` }} /></div>
            <strong>{done} of 4 uploaded</strong>
          </div>
        </div>
        <img className="tsm-pao" src="/pao.png" alt="Pao the panda" />
      </div>

      <div className="tsm-list">
        {docs.map((d) => {
          const look = DOCS[d.type]
          const locked = replaceOnly && !replaceOnly.includes(d.type)
          const isDone = d.status === 'uploaded'
          return (
            <div key={d.type} className={`tsm-row ${isDone ? 'done' : d.status === 'replace_requested' ? 'redo' : 'empty'}`}>
              <span className="tsm-row-icon" style={{ background: look.tint, color: look.color }}><Icon name={look.icon} size={20} /></span>
              <div className="tsm-row-text">
                <div className="tsm-row-title">{d.label} <span className="tsm-req">*</span></div>
                <div className="tsm-row-sub">
                  {d.status === 'replace_requested'
                    ? `New upload needed: ${d.replace_reason || 'please upload a new copy'}`
                    : isDone && d.file_name ? `${d.file_name} · ${formatBytes(d.size)}` : 'PDF, JPG, PNG · max 5MB'}
                </div>
              </div>
              <div className="tsm-row-actions">
                {isDone && <span className="tsm-chip"><Icon name="check" size={13} />Uploaded</span>}
                {!locked && (
                  <label className={isDone ? 'tsm-btn-ghost' : 'tsm-btn-dark'} aria-disabled={!!busy}>
                    {!isDone && <Icon name="upload" size={16} />}
                    {busy === d.type ? 'Uploading…' : isDone ? 'Replace' : 'Upload'}
                    <input type="file" hidden accept={DOC_ACCEPT} disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(d.type, f) }} />
                  </label>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {error && <p className="tsm-error" role="alert">{error}</p>}

      <div className="tsm-foot">
        <button type="button" className="tsm-btn-ghost tsm-btn-lg" onClick={onLater} disabled={!!busy}>Save and finish later</button>
        {!canSend && <span className="tsm-hint"><Icon name="info" size={14} /> Send to owner unlocks after all 4 are uploaded.</span>}
        <button type="button" className="tsm-btn-primary" onClick={send} disabled={!canSend || !!busy}>{busy === 'send' ? 'Sending…' : 'Send to owner'}</button>
      </div>
    </div>
  )
}

export default function TherapistSetupModal({ user, onLogout, onComplete }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const first = (data?.first_name || user?.name || '').split(' ')[0] || 'there'

  const load = useCallback(async () => {
    try {
      const d = await authFetch('/api/me/onboarding')
      if (!d.required) { onComplete(); return }
      setData(d); setError('')
    } catch (err) { setError(err.message || 'Could not load your setup.') }
  }, [onComplete])
  useEffect(() => { load() }, [load])

  const step = !data ? 0 : data.step === 'password' ? 0 : data.step === 'documents' ? 1 : 2

  return (
    <div className="tsm-backdrop">
      <div className="tsm-modal" role="dialog" aria-modal="true" aria-labelledby="tsm-title">
        <div className="tsm-head">
          <span className="tsm-head-icon"><Icon name="people" size={22} /></span>
          <div>
            <h2 id="tsm-title">Therapist setup</h2>
            <p>Complete these steps to start using TherapyPro</p>
          </div>
          <button type="button" className="tsm-close" onClick={onLogout} aria-label="Sign out" title="Sign out"><Icon name="x" size={18} /></button>
        </div>
        <Stepper current={step} />

        {!data && !error && <div className="tsm-body tsm-loading">Loading…</div>}
        {error && !data && (
          <div className="tsm-body">
            <p className="tsm-error" role="alert">{error}</p>
            <button type="button" className="tsm-btn-ghost" onClick={load}>Try again</button>
          </div>
        )}

        {data && step === 0 && <PasswordStep first={first} onDone={load} />}
        {data && step === 1 && (
          <DocumentsStep
            data={data}
            first={first}
            onChange={(documents) => setData((d) => ({ ...d, documents }))}
            onSent={load}
            onLater={onLogout}
          />
        )}
        {data && step === 2 && (
          <div className="tsm-body tsm-done">
            <img className="tsm-pao tsm-pao-big" src="/pao.png" alt="Pao the panda" />
            <span className="tsm-done-check"><Icon name="check" size={28} /></span>
            <h3>Thanks, {first}. The owner will review your documents.</h3>
            <p>You will get an email when your account is ready.</p>
            <button type="button" className="tsm-btn-primary" onClick={onLogout}>Sign out</button>
          </div>
        )}
      </div>
    </div>
  )
}
