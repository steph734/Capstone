// "We found your account" (mockup 363): the Google email belongs to an existing Patient account. Accounts are never
// connected by email alone, so the password is asked for once; after that either method signs in.
import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import LogoCircle from '../components/LogoCircle'
import ProviderLogo from '../components/ProviderLogo'
import { sha256Hex } from '../utils/hash'
import { PROVIDER_LABEL, postAuth, useSocialResult } from '../utils/socialAuth'
import './SocialAuth.css'

function EyeIcon({ open }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {open ? (
        <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>
      ) : (
        <><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></>
      )}
    </svg>
  )
}

export default function LinkAccount({ onSignedIn }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  const handle = useSocialResult(onSignedIn)
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!state?.linkToken) return <Navigate to="/login" replace state={{ notice: 'That sign in expired. Please continue with Google again.' }} />
  const provider = state.provider || 'google'
  const label = PROVIDER_LABEL[provider] || 'Google'
  const email = state.providerEmail || state.maskedEmail

  const submit = async (e) => {
    e.preventDefault()
    if (submitting) return
    if (!password) { setError('Enter your TherapyPro password.'); return }
    setError('')
    setSubmitting(true)
    // Hashed the same way as the login form (App.jsx), so the server's bcrypt compare matches.
    const res = await postAuth('/api/auth/link', { linkToken: state.linkToken, password: await sha256Hex(password) })
    const msg = handle(res)
    if (msg) {
      setError(msg)
      setSubmitting(false)
      if (res.status === 401 || res.status === 423) setPassword('')
    }
  }

  return (
    <div className="sa-page">
      <div className="sa-wrap">
        <LogoCircle onClick={() => navigate('/')} size="small" label="Back to home" />
        <div className="sa-card">
          <div className="sa-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
          </div>
          <h1 className="sa-title">We found your account</h1>
          <p className="sa-lead">
            <strong>{email}</strong> already has a TherapyPro account. Enter your password once to connect {label}. After that you can sign in with either.
          </p>

          <div className="sa-chip">
            <span className="sa-chip-logo"><ProviderLogo provider={provider} size={24} /></span>
            <div className="sa-chip-text">
              <span className="sa-chip-name">{label} account</span>
              <span className="sa-chip-email">{state.providerEmail || state.maskedEmail}</span>
            </div>
            <span className="sa-badge">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
              Verified
            </span>
          </div>

          <form onSubmit={submit} noValidate>
            <div className="sa-field">
              <label htmlFor="sa-password">Your TherapyPro password</label>
              <div className="sa-input">
                <span className="sa-input-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
                </span>
                <input id="sa-password" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} autoFocus
                  onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="sa-input-end" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}><EyeIcon open={show} /></button>
              </div>
            </div>

            {error && <p className="sa-error" role="alert">{error}</p>}

            <button type="submit" className="sa-btn" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Connecting…' : `Connect ${label} and sign in`}
            </button>
          </form>

          <div className="sa-links">
            <button type="button" className="sa-link" onClick={() => navigate('/forgot-password')}>Forgot password?</button>
            <button type="button" className="sa-link" onClick={() => navigate('/login', { replace: true })}>Cancel</button>
          </div>
        </div>
        <p className="sa-footnote">We never connect accounts by email alone. Your password confirms it is you.</p>
      </div>
    </div>
  )
}
