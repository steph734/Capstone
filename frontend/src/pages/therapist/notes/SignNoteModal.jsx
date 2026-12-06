import { useEffect, useRef, useState } from 'react'
import { Check, Eye, EyeOff, Lock, X, CircleCheck } from 'lucide-react'
import useDialogA11y from '../../../components/payments/useDialogA11y'
import SignatureCanvas, { hasRealSignature, strokesToPng, nameToPng } from './SignatureCanvas'
import './signModal.css'

// Two-step signing: 1) signature, 2) account password. Centered on every screen size.
//   onSubmit({ signature, password }) -> Promise; a thrown error keeps the modal open (401 = wrong password, 423 = locked).
//   onClose()  returnRef: the "Sign note" button; focus goes back to it when the modal closes.
export default function SignNoteModal({ onClose, onSubmit, returnRef, kind = 'note' }) {
  const [step, setStep] = useState(1)
  const [strokes, setStrokes] = useState([])
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState('')
  const [signature, setSignature] = useState(null) // PNG data URL, in memory only until the note is signed
  const [confirmClose, setConfirmClose] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  const pw = useRef(null) // the password lives only in the input, never in React state

  const drawn = typing ? typed.trim().length >= 2 : hasRealSignature(strokes)
  const dirty = strokes.length > 0 || typed.trim().length > 0
  const requestClose = () => { if (busy) return; if (dirty && !confirmClose) setConfirmClose(true); else onClose() }
  const ref = useDialogA11y({ onEscape: requestClose, locked: busy })

  // Lock the page behind the modal; give focus back to the Sign button.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev; setTimeout(() => returnRef?.current?.focus?.(), 0) }
  }, [returnRef])
  useEffect(() => { if (step === 2) pw.current?.focus() }, [step])

  const next = () => {
    if (!drawn) return
    setSignature(typing ? nameToPng(typed.trim()) : strokesToPng(strokes))
    setError(''); setStep(2)
  }
  const submit = async () => {
    const password = pw.current?.value || ''
    if (!password) { setError('Enter your password to sign.'); return }
    setBusy(true); setError('')
    try {
      await onSubmit({ signature, password })
    } catch (err) {
      if (err?.status === 401) setError("That password isn't right. Try again.")
      else if (err?.status === 423 || err?.status === 429) setError('Too many attempts. Try again in 15 minutes.')
      else setError(err?.fields?.signature || err?.message || 'Could not sign. Please try again.')
    } finally { if (pw.current) pw.current.value = ''; setBusy(false) } // cleared after every attempt
  }

  return (
    <div className="sn-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose() }}>
      <div ref={ref} className="sn-card" role="dialog" aria-modal="true" aria-labelledby="sn-title" tabIndex={-1}>
        <button type="button" className="sn-x" onClick={requestClose} disabled={busy} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <p className="sn-step">Step {step} of 2</p>
        <h2 id="sn-title" className="sn-title">{step === 1 ? `Sign this ${kind}` : 'Verify it is you'}</h2>
        <p className="sn-sub">{step === 1 ? 'Draw your signature below.' : `Confirm your password to lock the ${kind}.`}</p>
        <div className="sn-bar" aria-hidden="true"><i className="on" /><i className={step === 2 ? 'on' : ''} /></div>

        {confirmClose && (
          <div className="sn-confirm" role="alertdialog" aria-label="Discard signature?">
            <p>Close without signing? Your drawn signature will be discarded.</p>
            <div><button type="button" className="sn-btn ghost" onClick={() => setConfirmClose(false)} data-autofocus>Keep signing</button><button type="button" className="sn-btn" onClick={onClose}>Discard</button></div>
          </div>
        )}

        {step === 1 ? (
          <>
            {typing ? (
              <div className="sn-typed">
                <label htmlFor="sn-typed">Type your full name</label>
                <input id="sn-typed" value={typed} maxLength={60} onChange={(e) => setTyped(e.target.value)} autoComplete="name" />
                <div className="sn-typed-preview" aria-hidden="true">{typed.trim() || 'Your name'}</div>
              </div>
            ) : <SignatureCanvas strokes={strokes} onChange={setStrokes} />}
            <div className="sn-links">
              <button type="button" className="sn-link" onClick={() => { setTyping((t) => !t); setError('') }}>{typing ? 'Draw instead' : 'Type your name instead'}</button>
              {!typing && <button type="button" className="sn-link" onClick={() => setStrokes([])} disabled={!strokes.length}>Clear</button>}
            </div>
            {!typing && strokes.length > 0 && !drawn && <p className="sn-warn" role="status">Keep going. A real signature needs a longer stroke.</p>}
            <div className="sn-actions">
              <button type="button" className="sn-btn ghost" onClick={requestClose}>Cancel</button>
              <button type="button" className="sn-btn primary" onClick={next} disabled={!drawn}>Continue</button>
            </div>
          </>
        ) : (
          <>
            <div className="sn-added"><span><Check size={16} aria-hidden="true" />Signature added</span><button type="button" className="sn-link" onClick={() => { setStep(1); setError('') }} disabled={busy}>Change</button></div>
            <label className="sn-label" htmlFor="sn-pw">Account password</label>
            <div className="sn-field">
              <Lock size={16} aria-hidden="true" />
              <input id="sn-pw" ref={pw} type={show ? 'text' : 'password'} name="note-signing-password" autoComplete="current-password" disabled={busy}
                onFocus={(e) => e.target.scrollIntoView?.({ block: 'center', behavior: 'smooth' })}
                onChange={() => setError('')} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} aria-invalid={Boolean(error)} aria-describedby="sn-help sn-err" />
              <button type="button" className="sn-eye" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button>
            </div>
            <p id="sn-help" className="sn-help">Use the password you sign in with.</p>
            <p id="sn-err" className="sn-error" role="alert">{error}</p>
            <div className="sn-actions">
              <button type="button" className="sn-btn ghost" onClick={() => { setStep(1); setError('') }} disabled={busy}>Back</button>
              <button type="button" className="sn-btn primary" onClick={submit} disabled={busy}>{busy ? <span className="sn-spin" aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}{busy ? 'Signing…' : 'Sign and lock'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Shown after the note is signed.
export function SignedModal({ signer, when, onView, onBack, kind = 'note' }) {
  const ref = useDialogA11y({ onEscape: onBack })
  return (
    <div className="sn-overlay">
      <div ref={ref} className="sn-card sn-done" role="dialog" aria-modal="true" aria-labelledby="sn-done-title" tabIndex={-1}>
        <span className="sn-done-icon" aria-hidden="true"><CircleCheck size={34} /></span>
        <h2 id="sn-done-title" className="sn-title center">{kind === 'note' ? 'Note signed and locked' : 'Addendum signed'}</h2>
        <p className="sn-sub center">Signed by {signer} on {when}. {kind === 'note' ? 'It can no longer be edited. You can add an addendum if something needs to be corrected.' : 'It was added under the locked note.'}</p>
        <div className="sn-actions">
          <button type="button" className="sn-btn ghost" onClick={onBack}>Back to patients</button>
          <button type="button" className="sn-btn primary" onClick={onView} data-autofocus>View note</button>
        </div>
      </div>
    </div>
  )
}
