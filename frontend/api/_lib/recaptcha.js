// Google reCAPTCHA v2 ("I'm not a robot" checkbox) check for the login and sign-up forms.
// The browser widget (src/components/ReCaptcha.jsx) gives a one-time token; this asks Google whether it is valid.
//   RECAPTCHA_SECRET_KEY   server only (Vercel env + frontend/.env for `vercel dev`)
//   VITE_RECAPTCHA_SITE_KEY  the matching public key, built into the browser bundle
// Without RECAPTCHA_SECRET_KEY the check is skipped (logged once), so a local setup without keys still works.
const VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify'
let warned = false

const secret = () => String(process.env.RECAPTCHA_SECRET_KEY || '').trim().replace(/^["']|["']$/g, '')
export const recaptchaEnabled = () => !!secret()

// -> { ok: true } or { ok: false, reason }
export async function verifyRecaptcha(token, ip) {
  if (!recaptchaEnabled()) {
    if (!warned) { warned = true; console.warn('RECAPTCHA_SECRET_KEY is not set: the reCAPTCHA check is skipped.') }
    return { ok: true, skipped: true }
  }
  if (!token || typeof token !== 'string' || token.length > 4000) return { ok: false, reason: 'missing' }
  try {
    const body = new URLSearchParams({ secret: secret(), response: token })
    if (ip && ip !== 'unknown') body.set('remoteip', ip)
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 6000)
    const res = await fetch(VERIFY_URL, { method: 'POST', body, signal: ctl.signal }).finally(() => clearTimeout(timer))
    const data = await res.json().catch(() => ({}))
    if (data.success === true) return { ok: true }
    return { ok: false, reason: (data['error-codes'] || []).join(',') || 'rejected' }
  } catch (err) {
    // Google could not be reached: refuse (fail closed), the person can simply try again.
    console.error('reCAPTCHA verify failed:', err.message)
    return { ok: false, reason: 'unreachable' }
  }
}

// For a route: sends the 400 and returns false when the check fails.
export async function requireRecaptcha(req, res, ip) {
  const r = await verifyRecaptcha(req.body?.captchaToken, ip)
  if (r.ok) return true
  res.status(400).json({
    error: r.reason === 'unreachable' ? 'We could not check the "I\'m not a robot" box. Please try again.' : 'Please tick "I\'m not a robot" and try again.',
    code: 'CAPTCHA_FAILED',
  })
  return false
}
