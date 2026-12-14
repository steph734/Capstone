// First sign-in for a new hire added with "Add New Staff": Set your password -> Upload your documents -> Done.
// Until the Owner finishes "Review & add" this modal is the only thing the account can reach (the API refuses every
// other route with ONBOARDING_REQUIRED). Clicking outside never closes it; the X asks "Leave setup?" and signs out.
// API: GET /api/me/onboarding, POST /api/me/onboarding/password, POST /api/me/documents/:type, POST /api/me/documents/submit.
// Look: mockups 371-375 (small centered card, "Step N of 3" dots row, Pao beside the title).
import { useCallback, useEffect, useRef, useState } from 'react'
import { authFetch } from '../utils/session'
import { sha256Hex } from '../utils/hash'
import { uploadDocument, formatBytes, DOC_ACCEPT } from '../utils/docUpload'
import './TherapistSetupModal.css'
import './TherapistSetup.css'

const STEP_LABELS = ['Set your password', 'Upload documents', 'Done']
const DOCS = {
  ptr: { tint: '#e6f3ee', color: '#2f6b57', icon: 'file' },
  prc: { tint: '#fde8ef', color: '#c2185b', icon: 'award' },
  diploma: { tint: '#fff3d6', color: '#b7791f', icon: 'cap' },
  valid_id: { tint: '#e6eefc', color: '#2b59c3', icon: 'id' },
}

function Icon({ name, size = 18, strokeWidth = 2 }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'file': return <svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
    case 'award': return <svg {...p}><circle cx="12" cy="8" r="6" /><path d="M15.5 13 17 22l-5-3-5 3 1.5-9" /></svg>
    case 'cap': return <svg {...p}><path d="M22 10 12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></svg>
    case 'id': return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2" /><path d="M14 10h4M14 14h4" /></svg>
    case 'check': return <svg {...p}><polyline points="20 6 9 17 4 12" /></svg>
    case 'upload': return <svg {...p}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></svg>
    case 'info': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
    case 'x': return <svg {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>
    case 'eye': return <svg {...p}><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></svg>
    case 'eye-off': return <svg {...p}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><path d="M1 1l22 22" /></svg>
    default: return null
  }
}

// ── Shared shell: "Step N of 3" + dots + label, X with a "Leave setup?" check ──────────────────────────────────────
function Shell({ step, wide, single, onLeave, children }) {
  const [leaving, setLeaving] = useState(false)
  const cardRef = useRef(null)

  // Escape asks the same question as the X; Tab stays inside the card.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setLeaving(true); return }
      if (e.key !== 'Tab' || !cardRef.current) return
      const els = [...cardRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]):not([type="file"]), [tabindex="0"]')]
      if (!els.length) return
      const first = els[0], last = els[els.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    // Clicking the backdrop does nothing on purpose: setup can only be left through the X (which signs out).
    <div className="ts-backdrop">
      <div ref={cardRef} className={`ts-card ${wide ? 'ts-card-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="ts-title">
        <div className="ts-top">
          {!single && <span className="ts-stepno">Step {step + 1} of 3</span>}
          <span className="ts-dots" aria-hidden="true" hidden={single}>
            {[0, 1, 2].map((i) => <i key={i} className={i < step ? 'done' : i === step ? 'cur' : ''} />)}
          </span>
          {step > 0 && <span className="ts-steplabel">{STEP_LABELS[step]}</span>}
          <button type="button" className="ts-x" onClick={() => setLeaving(true)} aria-label="Leave setup and sign out"><Icon name="x" size={18} /></button>
        </div>
        {children}
        {leaving && (
          <div className="ts-leave" role="alertdialog" aria-modal="true" aria-labelledby="ts-leave-title" aria-describedby="ts-leave-text">
            <div className="ts-leave-box">
              <h3 id="ts-leave-title">Leave setup?</h3>
              <p id="ts-leave-text">You can finish it next time you sign in.</p>
              <div className="ts-leave-actions">
                <button type="button" className="ts-btn-outline" onClick={() => setLeaving(false)} autoFocus>Stay</button>
                <button type="button" className="ts-btn" onClick={onLeave}>Sign out</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function TitleRow({ title }) {
  return (
    <div className="ts-titlerow">
      <h2 id="ts-title">{title}</h2>
      <img className="ts-pao" src="/pao.png" alt="" width="54" height="54" />
    </div>
  )
}

// ── Step 1: Set your password ──────────────────────────────────────────────────────────────────────────────────────
function PasswordField({ id, label, value, onChange, valid, placeholder, autoFocus, disabled }) {
  const [show, setShow] = useState(false)
  return (
    <div className="ts-field">
      <label htmlFor={id}>{label}</label>
      <div className="ts-input-wrap">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-invalid={value ? !valid : undefined}
        />
        {valid && <span className="ts-field-ok" aria-hidden="true"><Icon name="check" size={18} strokeWidth={2.6} /></span>}
        <button type="button" className="ts-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} disabled={disabled}>
          <Icon name={show ? 'eye' : 'eye-off'} size={19} />
        </button>
      </div>
    </div>
  )
}

function PasswordStep({ first, onDone }) {
  const [pw, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const longEnough = pw.length >= 8
  const hasNumOrSym = /[0-9]/.test(pw) || /[^A-Za-z0-9]/.test(pw)
  const matches = pw.length > 0 && pw === confirm
  const pills = [
    { ok: longEnough, text: '8+ characters' },
    { ok: hasNumOrSym, text: 'Number or symbol' },
    { ok: matches, text: 'Passwords match' },
  ]
  const valid = longEnough && hasNumOrSym && matches

  const submit = async (e) => {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      // Hashed in the browser before it is sent, like every password in this app; it is never stored or logged here.
      await authFetch('/api/me/onboarding/password', { method: 'POST', body: { password: await sha256Hex(pw) } })
      setPw(''); setConfirm('')
      onDone()
    } catch (err) { setError(err.message || 'Could not save your password. Please try again.') } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} noValidate>
      <TitleRow title="Set your password" />
      <p className="ts-lead">Welcome, {first}. Choose a password only you know. You will use it with your email to sign in.</p>
      <PasswordField id="ts-pw" label="New password" value={pw} onChange={setPw} valid={longEnough && hasNumOrSym} autoFocus disabled={busy} />
      <PasswordField id="ts-pw2" label="Confirm password" value={confirm} onChange={setConfirm} valid={matches && longEnough && hasNumOrSym} placeholder="Repeat password" disabled={busy} />
      <ul className="ts-pills" aria-label="Password requirements">
        {pills.map((p) => (
          <li key={p.text} className={p.ok ? 'ok' : ''}>
            <Icon name="check" size={13} strokeWidth={2.6} />{p.text}<span className="ts-sr">{p.ok ? ' (met)' : ' (not met yet)'}</span>
          </li>
        ))}
      </ul>
      {error && <p className="ts-error" role="alert">{error}</p>}
      <button type="submit" className="ts-btn ts-btn-block" disabled={!valid || busy}>{busy ? 'Saving…' : 'Continue'}</button>
    </form>
  )
}

// ── Step 2: Upload your documents (redesign comes in build step 2) ────────────────────────────────────────────────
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
          <h3 id="ts-title">{replaceOnly ? `Welcome back, ${first}. One file needs a new upload` : `Welcome, ${first}. Upload your documents`}</h3>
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
    <Shell step={step} wide={step > 0} single={data?.password_only} onLeave={onLogout}>
      {!data && !error && <p className="ts-lead" id="ts-title">Loading…</p>}
      {error && !data && (
        <>
          <p className="ts-error" role="alert" id="ts-title">{error}</p>
          <button type="button" className="ts-btn-outline" onClick={load}>Try again</button>
        </>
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
          <h3 id="ts-title">Thanks, {first}. The owner will review your documents.</h3>
          <p>You will get an email when your account is ready.</p>
          <button type="button" className="tsm-btn-primary" onClick={onLogout}>Sign out</button>
        </div>
      )}
    </Shell>
  )
}
