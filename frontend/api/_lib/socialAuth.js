// "Continue with Google" / "Continue with Facebook".
//
// The browser only ever sends what the provider gave it (a Google ID token, a Facebook access token). Everything is
// checked here, with the provider, before anything is read from it. Then the same decision runs for every provider:
//
//   1. A user already linked to this provider account      -> the normal sign-in checks, then the normal session
//   2. A Patient with the same email                        -> 409 needsLink + linkToken  (confirm the password once)
//   3. A staff / Super Admin account with the same email    -> 409 staffUseOtherMethod    (connect it from Profile)
//   4. Nobody                                               -> 200 needsSignup + signupToken (Patient sign up)
//
// An account is never connected by email alone. linkToken / signupToken are short-lived, signed with a key derived
// from SESSION_SECRET (so they can never pass as a session token), bound to the provider account id, and single use.
import crypto from 'node:crypto'
import { OAuth2Client } from 'google-auth-library'
import { getDb } from './mongo.js'
import { User } from './models/user.js'
import { AuditLog } from './models/auditLog.js'
import { createSession, getClientIp } from './session.js'
import { blockingFor, downtimeBody, logMaintenanceSignIn } from './downtime.js'
import { onLoginSuccess } from './health/security.js'

export const PROVIDERS = ['google', 'facebook']
export const PROVIDER_LABEL = { google: 'Google', facebook: 'Facebook' }
export const SIGNUP_TOKEN_MS = 15 * 60 * 1000
export const LINK_TOKEN_MS = 10 * 60 * 1000
export const TERMS_VERSION = String(process.env.TERMS_VERSION || '2026-12').trim()
export const STAFF_MESSAGE = (provider) => `Staff accounts sign in with email and password. Connect ${PROVIDER_LABEL[provider] || provider} in your Profile.`

export class SocialError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra }
}

const superAdminSocialAllowed = () => String(process.env.ALLOW_SUPER_ADMIN_SOCIAL || '').trim().toLowerCase() === 'true'

// ── Provider verification ────────────────────────────────────────────────────
let googleClient = null
export async function verifyGoogle(credential) {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim()
  if (!clientId) throw new SocialError(500, 'Google sign in is not set up on the server.')
  if (typeof credential !== 'string' || !credential || credential.length > 4096) throw new SocialError(401, 'Google sign in failed. Please try again.')
  googleClient ||= new OAuth2Client(clientId)
  let p
  try {
    // Checks the signature against Google's keys, the audience (our client id), the issuer and the expiry.
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: clientId })
    p = ticket.getPayload()
  } catch {
    throw new SocialError(401, 'Google sign in failed. Please try again.')
  }
  if (!p?.sub || !['accounts.google.com', 'https://accounts.google.com'].includes(p.iss)) throw new SocialError(401, 'Google sign in failed. Please try again.')
  if (!p.email || p.email_verified !== true) throw new SocialError(401, 'Your Google account email is not verified. Verify it with Google and try again.')
  return { provider: 'google', id: String(p.sub), email: String(p.email).trim().toLowerCase(), emailVerified: true, name: String(p.name || '').trim(), picture: p.picture || null }
}

async function getJson(url, headers = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8000)
  try {
    const r = await fetch(url, { headers, signal: ctrl.signal })
    return { ok: r.ok, data: await r.json().catch(() => ({})) }
  } finally { clearTimeout(timer) }
}

// The Google logo button uses Google's token popup (initTokenClient), which returns an access token instead of an ID
// token. The token must have been issued to OUR client id (aud / azp), otherwise any app's Google token would work.
export async function verifyGoogleAccessToken(accessToken) {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim()
  if (!clientId) throw new SocialError(500, 'Google sign in is not set up on the server.')
  const failed = new SocialError(401, 'Google sign in failed. Please try again.')
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 4096) throw failed
  let info, user
  try {
    info = await getJson(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`)
    if (!info.ok) throw failed
    user = await getJson('https://openidconnect.googleapis.com/v1/userinfo', { Authorization: `Bearer ${accessToken}` })
    if (!user.ok) throw failed
  } catch {
    throw failed
  }
  const t = info.data
  const u = user.data
  if ((t.aud !== clientId && t.azp !== clientId) || !(Number(t.exp) * 1000 > Date.now()) || !t.sub || String(u.sub) !== String(t.sub)) throw failed
  const verified = u.email_verified === true || u.email_verified === 'true'
  if (!u.email || !verified) throw new SocialError(401, 'Your Google account email is not verified. Verify it with Google and try again.')
  return { provider: 'google', id: String(t.sub), email: String(u.email).trim().toLowerCase(), emailVerified: true, name: String(u.name || '').trim(), picture: u.picture || null }
}

// Facebook: the access token from FB.login must be valid and issued to OUR app (debug_token with the app token).
// Facebook emails are treated as unverified for linking: an existing account is never offered a password link.
export async function verifyFacebook(accessToken) {
  const appId = String(process.env.FACEBOOK_APP_ID || '').trim()
  const secret = String(process.env.FACEBOOK_APP_SECRET || '').trim()
  if (!appId || !secret) throw new SocialError(500, 'Facebook sign in is not set up on the server.')
  const failed = new SocialError(401, 'Facebook sign in failed. Please try again.')
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 4096) throw failed
  let dbg, me
  try {
    dbg = await getJson(`https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${secret}`)}`)
    const d = dbg.data?.data
    if (!dbg.ok || d?.is_valid !== true || String(d.app_id) !== appId || !d.user_id) throw failed
    me = await getJson(`https://graph.facebook.com/me?fields=id,name,email,picture&access_token=${encodeURIComponent(accessToken)}`)
    if (!me.ok || String(me.data.id) !== String(d.user_id)) throw failed
  } catch {
    throw failed
  }
  const m = me.data
  return { provider: 'facebook', id: String(m.id), email: m.email ? String(m.email).trim().toLowerCase() : null, emailVerified: false, name: String(m.name || '').trim(), picture: m.picture?.data?.url || null }
}

export async function verifyProvider(provider, body) {
  if (provider === 'google') return body?.accessToken ? verifyGoogleAccessToken(body.accessToken) : verifyGoogle(body?.credential)
  if (provider === 'facebook') {
    const p = await verifyFacebook(body?.accessToken)
    // Until the "confirm your email" step exists, a Facebook account without an email cannot sign up.
    if (!p.email) throw new SocialError(400, 'Your Facebook account does not share an email address. Sign up with your email instead, or use Google.', { needsEmail: true })
    return p
  }
  throw new SocialError(400, 'This sign in method is not available.')
}

// ── Signed, single-use step tokens ───────────────────────────────────────────
function tokenKey() {
  const s = String(process.env.SESSION_SECRET || '').trim()
  if (s.length < 32) throw new SocialError(500, 'Sessions are not configured on the server.')
  return crypto.createHmac('sha256', s).update('therapypro-social-auth-v1').digest()
}
const mac = (body) => crypto.createHmac('sha256', tokenKey()).update(body).digest()

export function signStepToken(kind, profile, ttlMs) {
  const payload = { k: kind, p: profile.provider, pid: profile.id, e: profile.email || null, ev: !!profile.emailVerified, n: profile.name || '', pic: profile.picture || null, jti: crypto.randomBytes(16).toString('hex'), exp: Date.now() + ttlMs }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${mac(body).toString('base64url')}`
}

// Returns the payload, or throws 401. Does NOT use the token up (see consumeStepToken).
export function readStepToken(kind, token) {
  const bad = () => new SocialError(401, 'This sign in has expired. Please start again.', { code: 'STEP_TOKEN_INVALID' })
  if (typeof token !== 'string' || token.length > 4096) throw bad()
  const [body, sig] = token.split('.')
  if (!body || !sig) throw bad()
  const given = Buffer.from(sig, 'base64url')
  const expected = mac(body)
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw bad()
  let p
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { throw bad() }
  if (p?.k !== kind || !PROVIDERS.includes(p.p) || !p.pid || !p.jti || !(p.exp > Date.now())) throw bad()
  return p
}

// Marks the token as used. A second use (replay, double click) is refused.
let usedIndexReady = false
export async function consumeStepToken(db, p) {
  const col = db.collection('social_auth_tokens_used')
  if (!usedIndexReady) {
    usedIndexReady = true
    await col.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }).catch(() => {})
  }
  try {
    await col.insertOne({ _id: p.jti, kind: p.k, provider: p.p, used_at: new Date(), expires_at: new Date(p.exp + 60 * 1000) })
  } catch (e) {
    if (e?.code === 11000) throw new SocialError(401, 'This sign in has expired. Please start again.', { code: 'STEP_TOKEN_USED' })
    throw e
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
export function maskEmail(email) {
  const [local, domain] = String(email || '').split('@')
  if (!local || !domain) return ''
  const keep = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${keep}${'*'.repeat(Math.max(1, Math.min(6, local.length - keep.length)))}@${domain}`
}

export async function auditSocial(user, action, req, description) {
  try {
    await AuditLog.create({ user_id: user._id, action, ip_address: getClientIp(req), description, created_at: new Date() })
  } catch (err) {
    console.error('audit log write failed:', err.message)
  }
}

export const findByProvider = (provider, id) => User.findOne({ auth_providers: { $elemMatch: { provider, provider_user_id: String(id) } } })

export function providerEntry(p) {
  return { provider: p.provider, provider_user_id: String(p.id), email: p.email || null, email_verified: !!p.emailVerified, linked_at: new Date() }
}

// Sign-in methods an account has right now (Profile > Sign in methods uses the same rule).
export function signInMethods(user) {
  const raw = typeof user?.toObject === 'function' ? user.toObject() : user || {}
  return { password: Boolean(raw.password), providers: (raw.auth_providers || []).map((a) => a.provider) }
}

// ── The normal sign-in checks, then the normal session ──────────────────────
// Same gates as the password login (auth-login.js): archived, locked, maintenance, invited-staff setup.
// Returns { status, body } for the route to send.
export async function finishSocialLogin(user, req, { provider, action = 'social_login' } = {}) {
  const now = new Date()
  if (user.is_archived) return { status: 403, body: { error: 'This account has been archived.' } }
  if (user.is_locked && user.lock_until && user.lock_until > now) {
    return { status: 423, body: { error: 'Account is temporarily locked. Try again later.', locked: true, lockUntil: user.lock_until } }
  }
  if (user.role === 'Super Admin' && !superAdminSocialAllowed()) {
    return { status: 409, body: { staffUseOtherMethod: true, error: STAFF_MESSAGE(provider) } }
  }
  const db = await getDb()
  const down = await blockingFor(db, user)
  if (down) return { status: 503, body: downtimeBody(down) }

  user.failed_login_attempts = 0
  user.is_locked = false
  user.lock_until = null
  user.last_login = now
  user.last_login_attempt = now
  await user.save()

  const ip = getClientIp(req)
  await onLoginSuccess(db, req, { ip, email: user.email, user: user.toObject() })
  const token = await createSession(user, req, { mfa: false })
  await logMaintenanceSignIn(db, user, ip)
  await auditSocial(user, action, req, `${user.email} signed in with ${PROVIDER_LABEL[provider] || provider}.`)
  // A new hire still in setup only gets the setup modal; the browser reads this flag (same as auth-login.js).
  const raw = user.toObject()
  const onboarding = raw.status === 'Invited' || raw.must_change_password === true
  return { status: 200, body: { success: true, user: { ...user.toSafeJSON(), ...(onboarding ? { onboarding: true } : {}) }, token } }
}

// ── The decision for POST /api/auth/google and /api/auth/facebook ────────────
export async function decideSocialLogin(profile, req) {
  const linked = await findByProvider(profile.provider, profile.id)
  if (linked) {
    // First sign in after linking, for an account whose email was never confirmed: Google just confirmed it.
    if (!linked.is_verified) {
      if (profile.emailVerified && profile.email && profile.email === linked.email) linked.is_verified = true
      else return { status: 403, body: { error: 'Please verify your email to continue. Sign in with your email and password first.' } }
    }
    return finishSocialLogin(linked, req, { provider: profile.provider })
  }

  const sameEmail = profile.email ? await User.findOne({ email: profile.email }) : null
  if (sameEmail) {
    if (sameEmail.role !== 'Patient') {
      return { status: 409, body: { staffUseOtherMethod: true, provider: profile.provider, error: STAFF_MESSAGE(profile.provider) } }
    }
    if (sameEmail.is_archived) return { status: 403, body: { error: 'This account has been archived.' } }
    // Only a provider that verified the email may even offer linking; the password is still required.
    if (!profile.emailVerified) return { status: 409, body: { error: 'Sign in with your email and password, then connect this account from your Profile.' } }
    return {
      status: 409,
      body: {
        needsLink: true,
        provider: profile.provider,
        maskedEmail: maskEmail(sameEmail.email),
        providerEmail: profile.email,
        linkToken: signStepToken('link', profile, LINK_TOKEN_MS),
      },
    }
  }

  return {
    status: 200,
    body: {
      needsSignup: true,
      provider: profile.provider,
      signupToken: signStepToken('signup', profile, SIGNUP_TOKEN_MS),
      profile: { name: profile.name, email: profile.email, picture: profile.picture, emailVerified: profile.emailVerified },
    },
  }
}
