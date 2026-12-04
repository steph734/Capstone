// POST /api/auth/google          { credential }                                      -> sign in, or the next step
// POST /api/auth/social-signup   { signupToken, username, phone?, role? }              -> create a Patient account
// POST /api/auth/link            { linkToken, password }                               -> connect the provider to an existing Patient
// (POST /api/auth/facebook { accessToken } uses providerLogin too, once Facebook is set up.)
//
// The decision logic lives in ../socialAuth.js. All three are public, rate limited (guard.js) and on the maintenance
// allowlist (maintenanceGate.js): like the password login, they decide themselves who may enter during maintenance.
import { getMongo, getDb } from '../mongo.js'
import { User } from '../models/user.js'
import { blockingFor, downtimeBody } from '../downtime.js'
import { checkPasswordReentry } from '../passwordCheck.js'
import {
  SocialError, PROVIDERS, PROVIDER_LABEL, TERMS_VERSION, verifyProvider, decideSocialLogin, readStepToken, consumeStepToken,
  findByProvider, providerEntry, finishSocialLogin, auditSocial, STAFF_MESSAGE,
} from '../socialAuth.js'

const PHONE_RE = /^[+()\d\s-]{7,20}$/

function post(req, res) {
  if (req.method === 'POST') return true
  res.setHeader('Allow', 'POST')
  res.status(405).json({ error: 'Method not allowed' })
  return false
}

function fail(res, err, what) {
  if (err instanceof SocialError) return res.status(err.status).json({ error: err.message, ...err.extra })
  console.error(`auth/${what} error:`, err?.message || err) // never the token or the password
  return res.status(500).json({ error: 'Could not sign you in. Please try again.' })
}

// POST /api/auth/google, /api/auth/facebook
export const providerLogin = (provider) => async function socialProviderLogin(req, res) {
  if (!post(req, res)) return
  try {
    if (!PROVIDERS.includes(provider)) return res.status(404).json({ error: 'Not found' })
    await getMongo()
    const profile = await verifyProvider(provider, req.body || {})
    const out = await decideSocialLogin(profile, req)
    return res.status(out.status).json(out.body)
  } catch (err) {
    return fail(res, err, provider)
  }
}

// POST /api/auth/social-signup
export async function socialSignup(req, res) {
  if (!post(req, res)) return
  try {
    await getMongo()
    const body = req.body || {}
    const p = readStepToken('signup', body.signupToken)
    // Social sign up creates Patient accounts only. Whatever role the browser sends is ignored.
    const role = 'Patient'
    const username = typeof body.username === 'string' ? body.username.trim() : ''
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    if (!username) return res.status(400).json({ field: 'username', error: 'Choose a username.' })
    if (username.length > 40) return res.status(400).json({ field: 'username', error: 'Use 40 characters or fewer.' })
    if (phone && !PHONE_RE.test(phone)) return res.status(400).json({ field: 'phone', error: 'Enter a valid phone number, or leave it empty.' })
    if (!p.e) return res.status(400).json({ needsEmail: true, error: 'We need an email address for your account.' })

    // Maintenance: a new Patient could not use the app anyway, so nothing is created.
    const db = await getDb()
    const down = await blockingFor(db, { role })
    if (down) return res.status(503).json(downtimeBody(down))

    if (await findByProvider(p.p, p.pid)) return res.status(409).json({ error: `This ${PROVIDER_LABEL[p.p]} account already has a TherapyPro account. Sign in instead.` })
    if (await User.exists({ email: p.e })) return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' })
    if (await User.exists({ username })) return res.status(409).json({ field: 'username', error: 'That username is taken. Try another one.' })

    await consumeStepToken(db, p)
    const now = new Date()
    let user
    try {
      user = await User.create({
        full_name: p.n || username,
        username,
        email: p.e,
        role,
        is_verified: true, // the account is confirmed by the provider sign in (it has no password to confirm by email)
        email_verified: p.ev === true, // Google verified the email; Facebook emails count as unverified
        status: 'Active',
        signup_method: p.p,
        auth_providers: [{ ...providerEntry({ provider: p.p, id: p.pid, email: p.e, emailVerified: p.ev }), linked_at: now }],
        terms_accepted_at: now,
        terms_version: TERMS_VERSION,
        ...(phone ? { phone } : {}),
      })
    } catch (err) {
      if (err?.code === 11000) {
        const field = err.keyPattern?.username ? 'username' : null
        return res.status(409).json(field ? { field, error: 'That username is taken. Try another one.' } : { error: 'This account already exists. Sign in instead.' })
      }
      throw err
    }
    await auditSocial(user, 'social_signup', req, `Patient account created with ${PROVIDER_LABEL[p.p]} (${user.email}).`)
    const out = await finishSocialLogin(user, req, { provider: p.p })
    return res.status(out.status).json({ ...out.body, created: true })
  } catch (err) {
    return fail(res, err, 'social-signup')
  }
}

// POST /api/auth/link
export async function linkProvider(req, res) {
  if (!post(req, res)) return
  try {
    await getMongo()
    const body = req.body || {}
    const p = readStepToken('link', body.linkToken)
    const password = typeof body.password === 'string' ? body.password : ''
    if (!password) return res.status(400).json({ error: 'Enter your password.' })

    const user = p.e ? await User.findOne({ email: p.e }) : null
    // Staff and Super Admin accounts are never linked here (they connect from Profile after a password sign in).
    if (!user) throw new SocialError(401, 'This sign in has expired. Please start again.')
    if (user.role !== 'Patient') return res.status(409).json({ staffUseOtherMethod: true, error: STAFF_MESSAGE(p.p) })
    if (user.is_archived) return res.status(403).json({ error: 'This account has been archived.' })
    const now = new Date()
    if (user.is_locked && user.lock_until && user.lock_until > now) {
      return res.status(423).json({ error: 'Too many wrong passwords. This account is locked for 5 minutes.', locked: true, lockUntil: user.lock_until })
    }

    // The password is the proof. Wrong passwords count toward the same 5-attempt lock as the login form.
    const db = await getDb()
    const check = await checkPasswordReentry(db, user.toObject(), password)
    if (!check.ok) {
      return res.status(check.locked ? 423 : 401).json({ error: check.locked ? check.error : 'That password is not right. Try again.', locked: !!check.locked })
    }

    const owner = await findByProvider(p.p, p.pid)
    if (owner && String(owner._id) !== String(user._id)) {
      return res.status(409).json({ error: `This ${PROVIDER_LABEL[p.p]} account is already connected to another TherapyPro account.` })
    }
    await consumeStepToken(db, p)

    const fresh = await User.findById(user._id) // checkPasswordReentry reset the counters directly in the collection
    if (!owner) {
      fresh.auth_providers = [...(fresh.auth_providers || []).filter((a) => a.provider !== p.p), providerEntry({ provider: p.p, id: p.pid, email: p.e, emailVerified: p.ev })]
      if (p.ev && p.e === fresh.email) { fresh.email_verified = true; fresh.is_verified = true }
      await fresh.save()
      await auditSocial(fresh, 'social_link', req, `${PROVIDER_LABEL[p.p]} connected to ${fresh.email} after password confirmation.`)
    }
    const out = await finishSocialLogin(fresh, req, { provider: p.p })
    return res.status(out.status).json({ ...out.body, linked: true })
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: 'This account is already connected to another TherapyPro account.' })
    return fail(res, err, 'link')
  }
}
