// Finish setup after "Continue with Google / Facebook" for someone without a TherapyPro account (mockup 367).
// Creates a Patient account (the server ignores any other role) with no password. The pending signupToken arrives in
// the router state; choosing another account below starts that provider's flow again and replaces it.
import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import LogoCircle from '../components/LogoCircle'
import ProviderLogo from '../components/ProviderLogo'
import SocialButtons from '../components/SocialButtons'
import { PROVIDER_LABEL, postAuth, useSocialResult } from '../utils/socialAuth'
import './SocialAuth.css'

// "Stephen Tatel" -> "stephentatel"
const suggestUsername = (name, email) => {
  const fromName = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
  const fromEmail = String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g, '')
  return (fromName || fromEmail).slice(0, 30)
}
const initialsOf = (name, email) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  const s = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || String(email || '?')).slice(0, 2)
  return s.toUpperCase()
}
const usernameProblem = (u) => (!u.trim() ? 'Choose a username.' : u.trim().length > 40 ? 'Use 40 characters or fewer.' : '')

const Icon = ({ children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const PersonIcon = () => <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Icon>
const CardIcon = () => <Icon><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M14 10h4M14 13h3" /></Icon>
const PhoneIcon = () => <Icon><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" /></Icon>
const ChevronIcon = () => <Icon><path d="M6 9l6 6 6-6" /></Icon>

export default function SocialFinishSetup({ onSignedIn }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  const handle = useSocialResult(onSignedIn)
  const profile = state?.profile || {}
  const provider = state?.provider || 'google'
  const label = PROVIDER_LABEL[provider] || 'Google'
  const [username, setUsername] = useState(() => suggestUsername(profile.name, profile.email))
  const [phone, setPhone] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!state?.signupToken) return <Navigate to="/login" replace state={{ notice: 'That sign in expired. Please continue with Google again.' }} />

  const invalidUsername = Boolean(usernameProblem(username))

  const submit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setError('')
    const problem = usernameProblem(username)
    if (problem) { setFieldErrors({ username: problem }); return }
    setFieldErrors({})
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
            <span className="sa-avatar" aria-hidden="true">{initialsOf(profile.name, profile.email)}</span>
            <div className="sa-chip-text">
              <span className="sa-chip-name" title={profile.name}>{profile.name || `${label} account`}</span>
              <span className="sa-chip-email" title={profile.email}>{profile.email}</span>
              {profile.emailVerified && (
                <span className="sa-badge">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                  Email verified by {label}
                </span>
              )}
            </div>
            <span className="sa-chip-logo"><ProviderLogo provider={provider} size={30} /></span>
          </div>

          <form onSubmit={submit} noValidate>
            <div className="sa-field">
              <label htmlFor="sa-role">Role</label>
              <div className="sa-row sa-row--fixed">
                <span className="sa-row-icon"><PersonIcon /></span>
                <input id="sa-role" type="text" value="Patient" readOnly aria-describedby="sa-role-hint" />
                <span className="sa-row-end sa-row-end--static" aria-hidden="true"><ChevronIcon /></span>
              </div>
              <p id="sa-role-hint" className="sa-hint">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>
                Self sign up is for patients. Staff join by invitation from the clinic.
              </p>
            </div>

            <div className="sa-field">
              <label htmlFor="sa-username">Username</label>
              <div className={`sa-row${fieldErrors.username ? ' sa-row--invalid' : ''}`}>
                <span className="sa-row-icon"><CardIcon /></span>
                <input id="sa-username" type="text" autoComplete="username" autoCapitalize="none" spellCheck="false" placeholder="Choose a username" value={username} maxLength={40}
                  aria-invalid={fieldErrors.username ? 'true' : undefined} aria-describedby={fieldErrors.username ? 'sa-username-err' : undefined}
                  onChange={(e) => { setUsername(e.target.value); if (fieldErrors.username) setFieldErrors((f) => ({ ...f, username: '' })) }} />
              </div>
              {fieldErrors.username && <p id="sa-username-err" className="sa-field-error">{fieldErrors.username}</p>}
            </div>

            <div className="sa-field">
              <label htmlFor="sa-phone">Phone <span className="sa-optional">(optional)</span></label>
              <div className={`sa-row${fieldErrors.phone ? ' sa-row--invalid' : ''}`}>
                <span className="sa-row-icon"><PhoneIcon /></span>
                <input id="sa-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="09XX XXX XXXX" value={phone} maxLength={20}
                  aria-invalid={fieldErrors.phone ? 'true' : undefined} aria-describedby={fieldErrors.phone ? 'sa-phone-err' : undefined}
                  onChange={(e) => { setPhone(e.target.value); if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: '' })) }} />
              </div>
              {fieldErrors.phone && <p id="sa-phone-err" className="sa-field-error">{fieldErrors.phone}</p>}
            </div>

            {error && <p className="sa-error" role="alert">{error}</p>}

            <button type="submit" className="sa-btn" disabled={invalidUsername} aria-busy={submitting}>
              {submitting ? 'Creating your account…' : 'Create my account'}
            </button>
            <p className="sa-terms">By creating an account you agree to the Terms and Privacy Policy.</p>
          </form>

          <SocialButtons label="or use a different account" onSignedIn={onSignedIn} disabled={submitting} />
        </div>
      </div>
    </div>
  )
}
