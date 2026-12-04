// Browser side of "Continue with Google / Facebook". The browser only passes along what the provider returned
// (a Google or Facebook access token); the server verifies it with the provider and decides (api/_lib/socialAuth.js).
//
// Both popups must open straight from the click, or popup blockers stop them, so the SDKs are preloaded when the logo
// buttons mount (preloadProviders) and the click handlers call them synchronously.
import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { notifyDowntime } from '../downtime/api'

export const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
export const FACEBOOK_APP_ID = String(import.meta.env.VITE_FACEBOOK_APP_ID || '').trim()
export const PROVIDER_LABEL = { google: 'Google', facebook: 'Facebook' }
export const providerConfigured = (p) => (p === 'google' ? Boolean(GOOGLE_CLIENT_ID) : p === 'facebook' ? Boolean(FACEBOOK_APP_ID) : false)

function loadScript(src, id) {
  return new Promise((resolve, reject) => {
    if (document.getElementById(id)) { resolve(); return }
    const s = document.createElement('script')
    s.id = id
    s.src = src
    s.async = true
    s.defer = true
    s.onload = () => resolve()
    s.onerror = () => { s.remove(); reject(new Error('load failed')) }
    document.head.appendChild(s)
  })
}

// ── Google (token popup from our own logo button) ──────────────────────────
let googleClient = null
let googlePending = null // { resolve } for the popup that is open right now
let googleLoad = null

function loadGoogle() {
  if (!GOOGLE_CLIENT_ID) return Promise.reject(new Error('not configured'))
  googleLoad ||= loadScript('https://accounts.google.com/gsi/client', 'gsi-client').then(() => {
    googleClient = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: 'openid email profile',
      callback: (resp) => { const p = googlePending; googlePending = null; p?.resolve(resp?.access_token ? { accessToken: resp.access_token } : null) },
      // A closed or cancelled popup is not an error: the button just resets.
      error_callback: () => { const p = googlePending; googlePending = null; p?.resolve(null) },
    })
  }).catch((e) => { googleLoad = null; throw e })
  return googleLoad
}

// Resolves { accessToken } or null (cancelled). Must be called from the click handler.
function googlePopup() {
  if (!googleClient) return null
  return new Promise((resolve) => {
    googlePending = { resolve }
    googleClient.requestAccessToken({ prompt: 'select_account' })
  })
}

// ── Facebook (FB.login with public_profile and email only) ─────────────────
let fbLoad = null
function loadFacebook() {
  if (!FACEBOOK_APP_ID) return Promise.reject(new Error('not configured'))
  fbLoad ||= new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId: FACEBOOK_APP_ID, version: 'v21.0', cookie: false, xfbml: false })
      resolve()
    }
    loadScript('https://connect.facebook.net/en_US/sdk.js', 'facebook-jssdk').catch((e) => { fbLoad = null; reject(e) })
  })
  return fbLoad
}
function facebookPopup() {
  if (!window.FB) return null
  return new Promise((resolve) => {
    window.FB.login((resp) => resolve(resp?.authResponse?.accessToken ? { accessToken: resp.authResponse.accessToken } : null), { scope: 'public_profile,email' })
  })
}

export function preloadProviders() {
  if (GOOGLE_CLIENT_ID) loadGoogle().catch(() => {})
  if (FACEBOOK_APP_ID) loadFacebook().catch(() => {})
}
// Opens the provider's popup. Returns a promise of the token payload, null when cancelled, or undefined when the SDK
// is not loaded yet (the caller shows a short "still loading" message).
export function openProviderPopup(provider) {
  const p = provider === 'google' ? googlePopup() : provider === 'facebook' ? facebookPopup() : null
  if (p) return p
  preloadProviders()
  return undefined
}

// ── API ─────────────────────────────────────────────────────────────────────
export async function postAuth(path, body) {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, ok: res.ok, data }
  } catch {
    return { status: 0, ok: false, data: { error: 'Could not reach the server. Please try again.' } }
  }
}

// Handles every answer the sign-in routes can give. `onSignedIn(user, token)` stores the session and returns the
// path to land on (the normal role redirect). Returns an error message to show, or '' when it navigated away.
export function useSocialResult(onSignedIn) {
  const navigate = useNavigate()
  return useCallback(({ status, ok, data }) => {
    if (ok && data.success && data.user && data.token) {
      const path = onSignedIn(data.user, data.token)
      navigate(path || '/', { replace: true })
      return ''
    }
    if (ok && data.needsSignup) {
      navigate('/signup/finish', { state: { signupToken: data.signupToken, provider: data.provider, profile: data.profile } })
      return ''
    }
    if (status === 409 && data.needsLink) {
      navigate('/link-account', { state: { linkToken: data.linkToken, provider: data.provider, maskedEmail: data.maskedEmail, providerEmail: data.providerEmail } })
      return ''
    }
    if (status === 503 && (data.code === 'SYSTEM_DOWNTIME' || data.maintenance)) {
      notifyDowntime({ fromLogin: true })
      return ''
    }
    if (status === 429) return 'Too many attempts. Please wait a minute and try again.'
    return data.error || 'Sign in did not work. Please try again.'
  }, [navigate, onSignedIn])
}

// Logo click → provider popup → server → next screen.
export function useSocialSignIn(onSignedIn) {
  const handle = useSocialResult(onSignedIn)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  // Called synchronously from the click (popup blockers), then awaits.
  const start = useCallback((provider) => {
    setError('')
    const popup = openProviderPopup(provider)
    if (popup === undefined) { setError(`${PROVIDER_LABEL[provider]} sign in is still loading. Try again in a moment.`); return }
    setBusy(provider)
    popup.then(async (payload) => {
      if (!payload) { setBusy(''); return } // cancelled: not an error
      const msg = handle(await postAuth(`/api/auth/${provider}`, payload))
      setBusy('')
      setError(msg)
    })
  }, [handle])
  return { busy, error, start }
}
