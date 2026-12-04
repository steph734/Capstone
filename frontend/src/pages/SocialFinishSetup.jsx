// Finish setup after "Continue with Google" for someone without a TherapyPro account (mockup 362).
// Creates a Patient account (the server ignores any other role) with no password. The pending signupToken arrives in
// the router state; choosing another account below starts that provider's flow again and replaces it.
import { useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import LogoCircle from '../components/LogoCircle'
import ProviderLogo from '../components/ProviderLogo'
import SocialButtons from '../components/SocialButtons'
import { PROVIDER_LABEL, postAuth, useSocialResult } from '../utils/socialAuth'
import './SocialAuth.css'

const suggestUsername = (name, email) => {
  const base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '') || String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g, '')
  return base.slice(0, 30)
}

const PersonIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
)
const AtIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M14 10h4M14 13h3" /></svg>
)
const PhoneIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></svg>
)

export default function SocialFinishSetup({ onSignedIn }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  const handle = useSocialResult(onSignedIn)
  const profile = state?.profile || {}
  const provider = state?.provider || 'google'
  const label = PROVIDER_LABEL[provider] || 'Google'
  const initialUsername = useMemo(() => suggestUsername(profile.name, profile.email), [profile.name, profile.email])
  const [username, setUsername] = useState(initialUsername)
  const [phone, setPhone] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!state?.signupToken) return <Navigate to="/login" replace state={{ notice: 'That sign in expired. Please continue with Google again.' }} />

  const submit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setError('')
    setFieldErrors({})
    if (!username.trim()) { setFieldErrors({ username: 'Choose a username.' }); return }
    setSubmitting(true)
    const res = await postAuth('/api/auth/social-signup', { signupToken: state.signupToken, role: 'Patient', username: username.trim(), phone: phone.trim() || undefined, acceptTerms: true })
    if (!res.ok && res.data.field) {
      setFieldErrors({ [res.data.field]: res.data.error })
      setSubmitting(false)
      return
    }
    const msg = handle(res)
    if (msg) { setError(msg); setSubmitting(false) }
  }

  return (
    <div className="sa-page">
      <div className="sa-wrap">
        <LogoCircle onClick={() => navigate('/')} size="small" label="Back to home" />
        <div className="sa-card">
          <h1 className="sa-title">Finish setting up</h1>
          <p className="sa-lead">You are almost in. Check your details and create your TherapyPro account.</p>

          <div className="sa-chip">
            {profile.picture ? <img className="sa-chip-pic" src={profile.picture} alt="" referrerPolicy="no-referrer" /> : <span className="sa-chip-logo"><ProviderLogo provider={provider} size={24} /></span>}
            <div className="sa-chip-text">
              <span className="sa-chip-name">{profile.name || `${label} account`}</span>
              <span className="sa-chip-email">{profile.email}</span>
            </div>
            {profile.emailVerified && (
              <span className="sa-badge">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                Email verified by {label}
              </span>
            )}
          </div>

          <form onSubmit={submit} noValidate>
            <div className="sa-field">
              <label htmlFor="sa-role">Role</label>
              <div className="sa-input">
                <span className="sa-input-icon"><PersonIcon /></span>
                <select id="sa-role" value="Patient" onChange={() => {}}>
                  <option value="Patient">Patient</option>
                </select>
              </div>
              <p className="sa-hint">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>
                Self sign up is for patients. Therapists, managers and owners join by invitation from the clinic.
              </p>
            </div>

            <div className="sa-field">
              <label htmlFor="sa-username">Username</label>
              <div className="sa-input">
                <span className="sa-input-icon"><AtIcon /></span>
                <input id="sa-username" type="text" autoComplete="username" placeholder="Choose a username" value={username} maxLength={40}
                  aria-invalid={fieldErrors.username ? 'true' : undefined} aria-describedby={fieldErrors.username ? 'sa-username-err' : undefined}
                  onChange={(e) => { setUsername(e.target.value); if (fieldErrors.username) setFieldErrors((f) => ({ ...f, username: '' })) }} />
              </div>
              {fieldErrors.username && <p id="sa-username-err" className="sa-field-error">{fieldErrors.username}</p>}
            </div>

            <div className="sa-field">
              <label htmlFor="sa-phone">Phone <span className="sa-optional">(optional)</span></label>
              <div className="sa-input">
                <span className="sa-input-icon"><PhoneIcon /></span>
                <input id="sa-phone" type="tel" autoComplete="tel" placeholder="09XX XXX XXXX" value={phone} maxLength={20}
                  aria-invalid={fieldErrors.phone ? 'true' : undefined}
                  onChange={(e) => { setPhone(e.target.value); if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: '' })) }} />
              </div>
              {fieldErrors.phone && <p className="sa-field-error">{fieldErrors.phone}</p>}
            </div>

            {error && <p className="sa-error" role="alert">{error}</p>}

            <button type="submit" className="sa-btn" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Creating your account…' : 'Create my account'}
            </button>
            <p className="sa-terms">By creating an account you agree to the Terms and Privacy Policy.</p>
          </form>

          <SocialButtons label="or use a different account" text="continue_with" onSignedIn={onSignedIn} disabled={submitting} />
        </div>
        <p className="sa-footnote">
          Already have an account?{' '}
          <button type="button" className="sa-link" onClick={() => navigate('/login')}>Login</button>
        </p>
      </div>
    </div>
  )
}
