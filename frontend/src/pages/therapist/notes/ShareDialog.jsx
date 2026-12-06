import { useEffect, useRef, useState } from 'react'
import { Mail, Send, Lock, AlertTriangle } from 'lucide-react'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import { shareInfo } from './notesApi'
import './shareModal.css'

// "Share this note" (guardian pane). Sections default to Subjective, Objective and Plan; Assessment stays private unless the
// therapist ticks it and confirms. The email address is read-only: the server always uses the one on the patient record.
const SECTIONS = [['subjective', 'Subjective', ''], ['objective', 'Objective', ''], ['assessment', 'Assessment', 'Clinical opinion, private by default'], ['plan', 'Plan', '']]
const DOMAINS = ['Cognitive', 'Physical', 'Occupational', 'Speech']

//   onShare({ sections, summary, domain, emailMode, confirmAssessment }, info) -> Promise      embedded: rendered inside ShareHub
export default function ShareDialog({ note, onShare, onClose, embedded = false }) {
  const [sections, setSections] = useState(['subjective', 'objective', 'plan'])
  const [summary, setSummary] = useState('')
  const [domain, setDomain] = useState(DOMAINS[0])
  const [emailOn, setEmailOn] = useState(false)
  const [mode, setMode] = useState('link')
  const [info, setInfo] = useState(null)
  const [askAssess, setAskAssess] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { let alive = true; shareInfo(note.id).then((i) => { if (alive) setInfo(i) }).catch(() => { if (alive) setInfo({ guardianEmail: null, allowClinicalEmail: false, failed: true }) }); return () => { alive = false } }, [note.id])
  const hasEmail = Boolean(info?.guardianEmail)
  const textAllowed = Boolean(info?.allowClinicalEmail)

  const toggle = (k) => {
    setError('')
    if (k === 'assessment' && !sections.includes('assessment')) { setAskAssess(true); return }
    setSections((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]))
  }
  const submit = async () => {
    if (!sections.length) { setError('Tick at least one section to share.'); return }
    if (emailOn && !hasEmail) { setError('There is no guardian email on file for this patient. Turn the email off, or add the email first.'); return }
    setBusy(true); setError('')
    try { await onShare({ sections, summary, domain, emailMode: emailOn ? mode : 'none', confirmAssessment: sections.includes('assessment') }, info) } catch (err) { setError(err.message || 'Could not share this note.'); setBusy(false) }
  }

  const inner = (
    <div className="sh-body">
      <p className="sh-label" id="sh-sections">Sections to share (unticked stay private)</p>
      <div className="sh-sections" role="group" aria-labelledby="sh-sections">
        {SECTIONS.map(([k, label, help]) => {
          const on = sections.includes(k)
          return (
            <label key={k} className={`sh-sec${on ? ' on' : ''}`}>
              <input type="checkbox" checked={on} onChange={() => toggle(k)} />
              <span className="sh-box" aria-hidden="true">{on ? '✓' : ''}</span>
              <span className="sh-sec-text"><b>{label}</b>{help && <small>{help}</small>}</span>
            </label>
          )
        })}
      </div>
      {askAssess && (
        <div className="sh-confirm" role="alertdialog" aria-label="Share the Assessment?">
          <AlertTriangle size={18} aria-hidden="true" />
          <div><p>The Assessment is your clinical opinion. Share it with the guardian?</p>
            <div className="sh-confirm-btns"><button type="button" className="sh-btn ghost" onClick={() => setAskAssess(false)} data-autofocus>Keep it private</button><button type="button" className="sh-btn" onClick={() => { setSections((c) => [...c, 'assessment']); setAskAssess(false) }}>Share Assessment</button></div></div>
        </div>
      )}
      <label className="sh-label" htmlFor="sh-area">Area</label>
      <select id="sh-area" className="sh-input" value={domain} onChange={(e) => setDomain(e.target.value)}>{DOMAINS.map((d) => <option key={d}>{d}</option>)}</select>
      <label className="sh-label" htmlFor="sh-summary">Parent-friendly summary (optional)</label>
      <textarea id="sh-summary" className="sh-input sh-area" value={summary} maxLength={1000} rows={2} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Ejayy did well on focus games this week." />

      <div className="sh-email">
        <div className="sh-email-row">
          <Mail size={18} aria-hidden="true" />
          <div className="sh-email-text"><b id="sh-email-t">Email a copy to the guardian</b><small>{!info ? 'Checking the email on file…' : hasEmail ? <>Sends to <b>{info.guardianEmail}</b></> : 'No guardian email on file for this patient.'}</small></div>
          <button type="button" role="switch" aria-checked={emailOn} aria-labelledby="sh-email-t" className={`sh-switch${emailOn ? ' on' : ''}`} disabled={!info || !hasEmail} onClick={() => { setEmailOn((v) => !v); setError('') }}><i /></button>
        </div>
        {emailOn && (
          <div className="sh-modes" role="radiogroup" aria-label="Email type">
            <button type="button" role="radio" aria-checked={mode === 'link'} className={`sh-mode${mode === 'link' ? ' on' : ''}`} onClick={() => setMode('link')}><b>Secure link</b><small>Recommended. Opens in the app after sign in.</small></button>
            <button type="button" role="radio" aria-checked={mode === 'text'} disabled={!textAllowed} className={`sh-mode${mode === 'text' ? ' on' : ''}`} onClick={() => setMode('text')}><b>Text in email</b><small>{textAllowed ? 'Shared sections inside the email.' : 'Turned off by the clinic.'}</small></button>
          </div>
        )}
      </div>
      <p className="sh-error" role="alert">{error}</p>
      <div className="sh-actions">
        <button type="button" className="sh-btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="sh-btn primary" onClick={submit} disabled={busy || !info}>{busy ? 'Sharing…' : <>{emailOn ? <Send size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}{emailOn ? 'Share and send' : 'Share'}</>}</button>
      </div>
    </div>
  )
  if (embedded) return inner
  return (
    <div className="sh-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sh-card" role="dialog" aria-modal="true" aria-label="Share this note">{inner}</div>
    </div>
  )
}

// "Stop sharing?" confirmation. An email that was already sent cannot be taken back, and the dialog says so.
export function StopSharingDialog({ emailed, busy, onCancel, onConfirm }) {
  const ref = useDialogA11y({ onEscape: busy ? () => {} : onCancel, locked: busy })
  return (
    <div className="sh-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel() }}>
      <div ref={ref} className="sh-card sh-small" role="alertdialog" aria-modal="true" aria-labelledby="sh-stop-t" tabIndex={-1}>
        <h3 id="sh-stop-t" className="sh-title">Stop sharing this note?</h3>
        <p className="sh-sub">The patient and guardian lose access in the app right away, and the email link stops working.{emailed ? ' An email that was already sent cannot be recalled.' : ''}</p>
        <div className="sh-actions">
          <button type="button" className="sh-btn ghost" onClick={onCancel} disabled={busy} data-autofocus>Keep sharing</button>
          <button type="button" className="sh-btn primary" onClick={onConfirm} disabled={busy}>{busy ? 'Stopping…' : 'Stop sharing'}</button>
        </div>
      </div>
    </div>
  )
}
