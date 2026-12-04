// "or login with" divider + the providers' own buttons, below the main button on Login, Sign up and the finish-setup
// screen. Google's button is drawn by Google Identity Services itself (official logo, text and styling).
// A closed or cancelled popup never calls back, so it is not an error: nothing to reset.
import { useEffect, useRef, useState } from 'react'
import { GOOGLE_CLIENT_ID, loadGoogle, setGoogleHandler, socialEnabled, useSocialSignIn } from '../utils/socialAuth'
import './SocialButtons.css'

function GoogleButton({ onCredential, text }) {
  const box = useRef(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setGoogleHandler(onCredential)
    loadGoogle()
      .then((google) => {
        if (cancelled || !box.current) return
        box.current.innerHTML = ''
        const width = Math.max(200, Math.min(400, Math.floor(box.current.getBoundingClientRect().width || 320)))
        google.accounts.id.renderButton(box.current, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text, logo_alignment: 'center', width })
      })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true; setGoogleHandler(null) }
  }, [onCredential, text])

  if (failed) return <p className="sb-note">Google sign in could not load. Check your connection or use your email and password.</p>
  return <div ref={box} className="sb-google" aria-busy="true" />
}

export default function SocialButtons({ label = 'or login with', text = 'continue_with', onSignedIn, disabled = false }) {
  const { busy, error, signIn } = useSocialSignIn(onSignedIn)
  // Google's button is drawn once per page, so it gets a stable callback that always calls the latest handler.
  const latest = useRef(null)
  useEffect(() => { latest.current = (credential) => { if (!busy && !disabled) signIn('google', { credential }) } }, [busy, disabled, signIn])
  const [stableGoogle] = useState(() => (credential) => latest.current?.(credential))

  if (!socialEnabled()) return null
  return (
    <div className="sb">
      <div className="sb-divider"><span>{label}</span></div>
      <div className={`sb-row${busy ? ' sb-row--busy' : ''}`}>
        {GOOGLE_CLIENT_ID && <GoogleButton onCredential={stableGoogle} text={text} />}
      </div>
      {busy && <p className="sb-note" role="status">Signing you in with Google…</p>}
      {error && <p className="sb-error" role="alert">{error}</p>}
    </div>
  )
}
