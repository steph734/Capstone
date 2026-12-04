import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ReCaptcha, { RECAPTCHA_ENABLED } from '../components/ReCaptcha'
import LogoCircle from '../components/LogoCircle'
import SocialButtons from '../components/SocialButtons'
import { sha256Hex } from '../utils/hash'
import './SignUp.css'

function PersonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
    </svg>
  )
}

function AtIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M16 12v1a4 4 0 0 1-8 0v-1" />
      <path d="M12 16v2M8 20h8" />
      <path d="M12 4v4" />
    </svg>
  )
}

function EnvelopeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M2 7l10 7 10-7" />
    </svg>
  )
}

function LockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function BadgeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="12" cy="10" r="2.5" />
      <path d="M8 17c0-2 1.8-3.5 4-3.5s4 1.5 4 3.5" />
    </svg>
  )
}

// Self sign up creates Patient accounts only; staff join by invitation (the server enforces this too).
const ROLES = ['Patient']

// 0-4 filled bars: 8+ characters, upper and lower case, a number, a symbol. A hint only; the server's rule is 8+.
const passwordStrength = (pw) => (pw ? [pw.length >= 8, /[a-z]/.test(pw) && /[A-Z]/.test(pw), /\d/.test(pw), /[^A-Za-z0-9]/.test(pw)].filter(Boolean).length : 0)
const STRENGTH_LABEL = ['none', 'weak', 'fair', 'good', 'strong']

export default function SignUp({ onLogoClick, onLoginClick, onSocialSignedIn }) {
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Patient')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // "I'm not a robot": one-time token, checked by /api/auth/signup.
  const [captchaToken, setCaptchaToken] = useState(null)
  const captchaRef = useRef(null)
  const strength = passwordStrength(password)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!fullName.trim() || !username.trim() || !email.trim() || !role || !password) {
      setError('Please fill in every field.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (RECAPTCHA_ENABLED && !captchaToken) {
      setError('Please tick "I\'m not a robot".')
      return
    }

    setSubmitting(true)
    let created = false
    try {
      // Hashed client-side so the raw password never appears in the request
      // payload — must match the hashing done at login (App.jsx) and reset
      // (ResetPassword.jsx) so the server's bcrypt compare keeps working.
      const passwordHash = await sha256Hex(password)
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          username: username.trim(),
          email: email.trim(),
          role,
          password: passwordHash,
          captchaToken,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not create your account.')
      created = true
      // Account created in MongoDB (unverified). A 6-digit code was emailed —
      // send them to the verification screen before they can sign in.
      navigate('/verify-otp', {
        state: { email: (data.email || email.trim()).toLowerCase() },
      })
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Cannot reach the server. Run the app with `vercel dev` so /api routes are served."
          : err.message
      )
    } finally {
      setSubmitting(false)
      // The token was used up: a retry needs the box ticked again.
      if (!created) captchaRef.current?.reset()
    }
  }

  return (
    <div className="signup-page">
      <div className="signup-container">
        <div className="signup-header">
          <LogoCircle onClick={() => navigate('/')} size="small" label="Back to home" />
          <h1 className="signup-title">Create your account</h1>
          <p className="signup-subtitle">Let&apos;s get you started</p>
        </div>

        <form className="signup-form" onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="fullName">Full Name</label>
            <div className="input-wrapper">
              <span className="input-icon"><PersonIcon /></span>
              <input
                id="fullName"
                type="text"
                placeholder="Enter your full name"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="username">Username</label>
            <div className="input-wrapper">
              <span className="input-icon"><AtIcon /></span>
              <input
                id="username"
                type="text"
                placeholder="Choose a username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="email">Email</label>
            <div className="input-wrapper">
              <span className="input-icon"><EnvelopeIcon /></span>
              <input
                id="email"
                type="email"
                placeholder="Enter your email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="role">Role</label>
            <div className="input-wrapper">
              <span className="input-icon"><BadgeIcon /></span>
              <select
                id="role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <p className="signup-role-note">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>
              Self sign up is for patients. Therapists, managers and owners join by invitation from the clinic.
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <div className="input-wrapper">
              <span className="input-icon"><LockIcon /></span>
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Create a password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  {showPassword ? (
                    <>
                      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
                      <circle cx="12" cy="12" r="3" />
                    </>
                  ) : (
                    <>
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </>
                  )}
                </svg>
              </button>
            </div>
            <div className="signup-strength" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => <span key={n} className={n <= strength ? 'on' : ''} />)}
            </div>
            {password && <span className="signup-sr-only" aria-live="polite">Password strength: {STRENGTH_LABEL[strength]}</span>}
          </div>

          <ReCaptcha ref={captchaRef} onChange={(t) => { setCaptchaToken(t); if (t) setError('') }} />

          {error && <p className="signup-error" role="alert">{error}</p>}

          <button type="submit" className="signup-btn" disabled={submitting || (RECAPTCHA_ENABLED && !captchaToken)}>
            {submitting ? 'Creating account…' : 'Sign up'}
          </button>
          <p className="signup-terms">By creating an account you agree to the Terms and Privacy Policy.</p>
        </form>

        {onSocialSignedIn && <SocialButtons label="or sign up with" onSignedIn={onSocialSignedIn} disabled={submitting} />}

        <p className="login-text">
          Already have an account?{' '}
          <button type="button" className="login-link" onClick={() => navigate('/login')}>
            Login
          </button>
        </p>
      </div>
    </div>
  )
}
