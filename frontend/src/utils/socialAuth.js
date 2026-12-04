// Browser side of "Continue with Google / Facebook". The browser only passes along what the provider returned
// (a Google ID token); the server verifies it and decides (api/_lib/socialAuth.js).
import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { notifyDowntime } from '../downtime/api'

export const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
export const socialEnabled = () => Boolean(GOOGLE_CLIENT_ID)
export const PROVIDER_LABEL = { google: 'Google', facebook: 'Facebook' }

// ── Google Identity Services ────────────────────────────────────────────────
let gisPromise = null
let gisReady = false
let googleHandler = null // the button on screen right now owns the callback

export function loadGoogle() {
  if (gisPromise) return gisPromise
  gisPromise = new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google)
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.defer = true
    s.onload = () => resolve(window.google)
    s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign in.')) }
    document.head.appendChild(s)
  }).then((google) => {
    if (!gisReady) {
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (resp) => { if (resp?.credential) googleHandler?.(resp.credential) },
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        itp_support: true,
      })
      gisReady = true
    }
    return google
  })
  return gisPromise
}
export const setGoogleHandler = (fn) => { googleHandler = fn }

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

// Login / Sign up / finish-setup: "Continue with Google" → server → next screen.
export function useSocialSignIn(onSignedIn) {
  const handle = useSocialResult(onSignedIn)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const signIn = useCallback(async (provider, payload) => {
    setError('')
    setBusy(provider)
    const msg = handle(await postAuth(`/api/auth/${provider}`, payload))
    setBusy('')
    setError(msg)
  }, [handle])
  return { busy, error, setError, signIn }
}
