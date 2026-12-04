import bcrypt from 'bcryptjs'
import { getMongo, getDb } from '../mongo.js'
import { blockingFor, downtimeBody, logMaintenanceSignIn } from '../downtime.js'
import { onLoginFailure, onLoginSuccess, recordInjection } from '../health/security.js'
import { User } from '../models/user.js'
import { AuditLog } from '../models/auditLog.js'
import { EmailOtp } from '../models/emailOtp.js'
import { createSession } from '../session.js'
import { recordFirstSignIn } from '../staffOnboarding.js'
import { requireRecaptcha } from '../recaptcha.js'
import { tooManyRequests } from '../rateLimit.js'
import { OTP_TTL_MS, OTP_RESEND_COOLDOWN_MS, generateCode, hashCode, sendOtpEmail } from '../otp.js'

const MAX_FAILED_ATTEMPTS = 5
const LOCK_DURATION_MS = 5 * 60 * 1000

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  if (forwarded) return String(forwarded).split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

async function logAudit(fields) {
  try {
    await AuditLog.create({ created_at: new Date(), ...fields })
  } catch (err) {
    console.error('audit log write failed:', err.message)
  }
}

// Emailed sign-in codes are off for every role: a correct password signs you in.
// (Signup email verification is separate and unchanged.) To bring the second
// step back for patients and therapists, set REQUIRE_LOGIN_2FA=true.
const needsSecondFactor = (role) => (role === 'Therapist' || role === 'Patient') && String(process.env.REQUIRE_LOGIN_2FA || '').trim().toLowerCase() === 'true'

async function issueOtp({ email, name, purpose = 'signup' }) {
  const code = generateCode()
  const code_hash = await hashCode(code)
  const now = Date.now()
  await EmailOtp.findOneAndUpdate(
    { email, purpose },
    { email, purpose, code_hash, attempts: 0, expires_at: new Date(now + OTP_TTL_MS), last_sent_at: new Date(now) },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  )
  await sendOtpEmail({ email, name, code, purpose })
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  try {
    await getMongo()
    const body = req.body || {}
    if ((body.email != null && typeof body.email !== 'string') || (body.password != null && typeof body.password !== 'string') || (body.username != null && typeof body.username !== 'string')) {
      await recordInjection(await getDb(), req, getClientIp(req), 'the login form')
      return res.status(400).json({ error: 'Email and password are required.' })
    }
    const identifier = String(body.email || body.username || '').trim().toLowerCase()
    const password = String(body.password || '')

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Email and password are required.' })
    }

    // Slow down password guessing: per network address and per account (the account lock still applies too).
    if (await tooManyRequests(res, `login-ip:${getClientIp(req)}`, { max: 40, windowMs: 10 * 60 * 1000 })) return
    if (await tooManyRequests(res, `login-user:${identifier}`, { max: 15, windowMs: 10 * 60 * 1000 })) return
    // "I'm not a robot": checked before the password, so a bot cannot even test passwords.
    if (!(await requireRecaptcha(req, res, getClientIp(req)))) return

    const user = await User.findOne({ $or: [{ email: identifier }, { username: identifier }] })
    if (!user) {
      await onLoginFailure(await getDb(), req, { ip: getClientIp(req), email: identifier, user: null })
      return res.status(401).json({ error: 'Invalid email or password.' })
    }
    if (user.is_archived) {
      return res.status(403).json({ error: 'This account has been archived.' })
    }
    const now = new Date()
    const clientIp = getClientIp(req)
    // Set once a lockout is triggered and never cleared until a login
    // succeeds, so a failure arriving after `lock_until` has passed (i.e.
    // still failing once the 5-minute lock has run out) is distinguishable
    // from a normal first-time failure.
    const wasLockedAndExpired = Boolean(user.is_locked && user.lock_until && user.lock_until <= now)

    if (user.is_locked && user.lock_until && user.lock_until > now) {
      return res.status(423).json({
        error: 'Account is temporarily locked. Try again later.',
        locked: true,
        lockUntil: user.lock_until,
      })
    }

    // A Google / Facebook-only account has no password: any password is simply wrong (same answer, same counter).
    const ok = user.password ? await bcrypt.compare(password, user.password) : false
    user.last_login_attempt = now

    if (!ok) {
      user.failed_login_attempts = (user.failed_login_attempts || 0) + 1

      if (wasLockedAndExpired) {
        await logAudit({
          user_id: user._id,
          action: 'login_failed_after_lockout',
          ip_address: clientIp,
          description: `Failed login for ${user.email} after a previous 5-minute account lockout had already expired.`,
        })
      }

      if (user.failed_login_attempts >= MAX_FAILED_ATTEMPTS) {
        const alreadyLocked = user.is_locked
        user.is_locked = true
        user.lock_until = new Date(now.getTime() + LOCK_DURATION_MS)
        if (!alreadyLocked) {
          await logAudit({
            user_id: user._id,
            action: 'account_locked',
            ip_address: clientIp,
            description: `Account locked for 5 minutes after ${user.failed_login_attempts} failed login attempts.`,
          })
        }
      }

      await user.save()
      await onLoginFailure(await getDb(), req, { ip: clientIp, email: identifier, user: user.toObject() })
      const locked = user.is_locked && user.lock_until > now
      return res.status(locked ? 423 : 401).json({
        error: locked
          ? 'Too many failed attempts. Account locked for 5 minutes.'
          : 'Invalid email or password.',
        locked,
        lockUntil: locked ? user.lock_until : undefined,
      })
    }

    // A new hire signing in with the temporary password from the Add New Staff email (api/_lib/staffOnboarding.js).
    // It only works for 48 hours. Having it proves they own the address, so no verification code is needed.
    const rawUser = user.toObject()
    const tempLogin = rawUser.must_change_password === true && !!rawUser.temp_password_expires_at
    if (tempLogin && new Date(rawUser.temp_password_expires_at) <= now) {
      await user.save()
      return res.status(403).json({ error: 'Your temporary password has expired. Ask the clinic owner to resend your login.', code: 'TEMP_PASSWORD_EXPIRED' })
    }
    if (tempLogin && !user.is_verified) user.is_verified = true

    // Credentials are right, but the email was never confirmed — issue a fresh
    // code and send them to the verification screen instead of logging in.
    if (!user.is_verified) {
      await user.save() // persist last_login_attempt
      try {
        const existing = await EmailOtp.findOne({ email: user.email, purpose: 'signup' })
        const stale = !existing || Date.now() - existing.last_sent_at.getTime() >= OTP_RESEND_COOLDOWN_MS
        if (stale) await issueOtp({ email: user.email, name: user.full_name })
      } catch (mailErr) {
        console.error('login OTP re-send failed:', mailErr.message)
      }
      return res.status(403).json({
        error: 'Please verify your email to continue. We just sent you a 6-digit code.',
        requiresVerification: true,
        email: user.email,
      })
    }

    // System maintenance: the right password, but this account may not sign in right now. The browser shows the
    // maintenance screen. Super Admins and test accounts (maintenance_bypass) sign in normally. The lockout rules
    // above apply to everyone, test accounts included.
    const down = await blockingFor(await getDb(), user)
    if (down) return res.status(503).json(downtimeBody(down))

    if (needsSecondFactor(user.role)) {
      // Password was right; don't clear the failure counter or sign in until the code is too.
      await user.save()
      try {
        await issueOtp({ email: user.email, name: user.full_name, purpose: 'login2fa' })
      } catch (mailErr) {
        console.error('login 2FA code send failed:', mailErr.message)
        return res.status(502).json({ error: 'We could not email your sign-in code. Please try again.' })
      }
      return res.status(200).json({ requires2fa: true, email: user.email, message: 'We emailed you a 6-digit sign-in code.' })
    }

    user.failed_login_attempts = 0
    user.is_locked = false
    user.lock_until = null
    user.last_login = now
    await user.save()

    await onLoginSuccess(await getDb(), req, { ip: clientIp, email: identifier, user: user.toObject() })
    const token = await createSession(user, req, { mfa: false })
    await logMaintenanceSignIn(await getDb(), user, clientIp)
    if (tempLogin) await recordFirstSignIn(await getDb(), rawUser, clientIp, 'temporary password')
    // A new hire still in setup (Add New Staff, step 3) only gets the setup modal; the browser reads this flag.
    const raw = user.toObject()
    const onboarding = raw.status === 'Invited' || raw.must_change_password === true
    return res.status(200).json({ success: true, user: { ...user.toSafeJSON(), ...(onboarding ? { onboarding: true } : {}) }, token })
  } catch (err) {
    console.error('auth/login error:', err)
    return res.status(500).json({ error: 'Could not sign you in.' })
  }
}
