// Server-issued sessions. The rest of this app identifies callers by an email
// the browser sends, which anyone can forge; the SOAP-note APIs instead
// require a signed bearer token that only the login routes can mint.
//
// A token is `base64url(payload).base64url(hmac)`; the payload carries only a
// session id, and every request is checked against the `sessions` collection
// (revoked? expired? idle too long?), so logging out or locking a session
// takes effect immediately on the server.
import crypto from 'node:crypto'
import { ObjectId } from 'mongodb'
import { getDb, getProdDb, getSandboxDb } from './mongo.js'
import { audit } from './noteAccess.js'

// Super Admin scoped sessions (see api/_lib/viewAs.js). The `sessions` row itself always lives in production; for a
// sandbox session its user is a demo account in the sandbox database.
async function usersDbFor(session) {
  return session?.scope?.kind === 'sandbox' ? getSandboxDb() : getProdDb()
}
// A module session belongs to the Super Admin but opens the Owner module: routes see the module's role.
function effectiveUser(user, session) {
  if (session?.scope?.kind === 'module' && user?.role === 'Super Admin' && session.role) return { ...user, role: session.role, actor_role: 'Super Admin' }
  return user
}

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000
// Idle logout: 10 minutes without activity, then a 60 second warning, then the session is over.
// The browser enforces this for the user's benefit; THIS is the enforcement (a tampered browser or a stolen token cannot outlive it).
// Defaults match src/config/idle.js. Both can be changed with IDLE_TIMEOUT_MS / IDLE_WARNING_MS (server env) for testing.
export const IDLE_TIMEOUT_MS = Number(process.env.IDLE_TIMEOUT_MS) || 10 * 60 * 1000
export const IDLE_WARNING_MS = Number(process.env.IDLE_WARNING_MS) || 60 * 1000
const IDLE_GRACE_MS = 5 * 1000 // clock differences between browser and server
export const TOUCH_THROTTLE_MS = 30 * 1000 // last_seen is written at most this often, so the limit allows for that much lag
export const IDLE_LIMIT_MS = IDLE_TIMEOUT_MS + IDLE_WARNING_MS + IDLE_GRACE_MS + TOUCH_THROTTLE_MS
export const IDLE_LOCK_MS = IDLE_LIMIT_MS // kept for older imports

function secret() {
  const s = String(process.env.SESSION_SECRET || '').trim()
  if (s.length < 32) {
    const e = new Error('Sessions are not configured on the server (SESSION_SECRET, 32+ characters).')
    e.status = 500
    throw e
  }
  return s
}
const b64 = (buf) => Buffer.from(buf).toString('base64url')
const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest()

export function signToken(payload) {
  const body = b64(JSON.stringify(payload))
  return `${body}.${b64(sign(body))}`
}
export function verifyToken(token) {
  const [body, mac] = String(token || '').split('.')
  if (!body || !mac) return null
  const expected = sign(body)
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return null }
}

export function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for']
  if (fwd) return String(fwd).split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

// Called by the login routes after the password (and, for therapists and
// owners, the emailed code) has been verified.
export async function createSession(user, req, { mfa = false } = {}) {
  const db = await getProdDb()
  const now = new Date()
  const { insertedId } = await db.collection('sessions').insertOne({
    user_id: user._id, role: user.role, email: user.email, mfa,
    created_at: now, last_seen: now, expires_at: new Date(now.getTime() + SESSION_TTL_MS),
    revoked: false, ip: getClientIp(req), user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300),
  })
  return signToken({ sid: String(insertedId), uid: String(user._id), exp: now.getTime() + SESSION_TTL_MS })
}

export async function revokeSession(sessionId, reason = 'manual') {
  const db = await getProdDb()
  await db.collection('sessions').updateOne({ _id: new ObjectId(sessionId) }, { $set: { revoked: true, revoked_at: new Date(), revoked_reason: reason } })
}

// Resolves the caller from the Authorization header, or sends the 401/403 and
// returns null. `idle: false` skips the idle check (used by re-authentication,
// which is how a locked session is unlocked). `touch: false` still enforces the
// idle lock but does not count the request as user activity (used by background
// sync, so it can never keep an idle session alive).
export async function requireSession(req, res, { roles, idle = true, touch = true, auditDenied = false } = {}) {
  try {
    const header = String(req.headers?.authorization || '')
    const payload = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null
    if (!payload || !payload.sid || payload.exp < Date.now()) {
      res.status(401).json({ error: 'Please sign in again.', code: 'NO_SESSION' })
      return null
    }
    if (!ObjectId.isValid(String(payload.sid))) { res.status(401).json({ error: 'Please sign in again.', code: 'NO_SESSION' }); return null }
    const prod = await getProdDb()
    const db = await getDb() // the sandbox database inside a sandbox request
    const session = await prod.collection('sessions').findOne({ _id: new ObjectId(payload.sid) })
    if (!session || session.revoked || session.expires_at < new Date()) {
      res.status(401).json({ error: 'Your session has ended. Please sign in again.', code: 'NO_SESSION', reason: !session ? 'not_found' : session.revoked ? `revoked:${session.revoked_reason || 'unknown'}` : 'expired' })
      return null
    }
    if (idle && Date.now() - session.last_seen.getTime() > IDLE_LIMIT_MS) {
      // Over the idle limit: the session is ended for good (not just locked) and the logout is written to the audit trail.
      await prod.collection('sessions').updateOne({ _id: session._id, revoked: false }, { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'idle' } }).catch(() => {})
      const who = await (await usersDbFor(session)).collection('users').findOne({ _id: session.user_id }, { projection: { role: 1 } }).catch(() => null)
      await audit(prod, { user: { _id: session.user_id, role: session.role || who?.role }, action: 'session_idle_logout', ip: getClientIp(req), meta: { session_id: String(session._id), detected_by: 'server' } }).catch(() => {})
      res.status(401).json({ error: 'You were signed out after 10 minutes of inactivity. Please sign in again.', code: 'SESSION_IDLE' })
      return null
    }
    const realUser = await (await usersDbFor(session)).collection('users').findOne({ _id: session.user_id })
    const user = effectiveUser(realUser, session)
    if (!user || user.is_archived || (user.is_locked && user.lock_until && user.lock_until > new Date())) {
      res.status(403).json({ error: 'This account cannot access notes right now.', code: 'ACCOUNT_BLOCKED' })
      return null
    }
    if (roles && !roles.includes(user.role)) {
      // Optional: record the refusal (used by the session-note routes: every 403 is logged).
      if (auditDenied) await audit(db, { user, action: 'denied', ip: getClientIp(req), meta: { attempted: `${req.method} ${String(req.originalUrl || req.url || '').split('?')[0]}` } }).catch(() => {})
      res.status(403).json({ error: 'You do not have access to this.', code: 'FORBIDDEN' })
      return null
    }
    // Throttled: at most one write per session every TOUCH_THROTTLE_MS (the idle limit above allows for this lag).
    // Sliding expiry: people who are active are never cut off by the 8h cap. Super Admin scoped sessions keep their
    // fixed 30-minute end (only last_seen moves, and it is the scoped session's own row, never the user's).
    if (idle && touch && Date.now() - session.last_seen.getTime() > TOUCH_THROTTLE_MS) await prod.collection('sessions').updateOne({ _id: session._id }, { $set: session.scope ? { last_seen: new Date() } : { last_seen: new Date(), expires_at: new Date(Date.now() + SESSION_TTL_MS) } })
    return { db, user, session, ip: getClientIp(req) }
  } catch (err) {
    console.error('requireSession error:', err.message)
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not verify your session.' })
    return null
  }
}

// Who is calling, without answering: { session, user } for a valid, unexpired, unrevoked session, otherwise null.
// Used by the maintenance gate, which runs before the route's own (strict) session check.
export async function peekSession(req) {
  try {
    const header = String(req.headers?.authorization || '')
    const payload = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null
    if (!payload?.sid || payload.exp < Date.now() || !ObjectId.isValid(String(payload.sid))) return null
    const prod = await getProdDb()
    const session = await prod.collection('sessions').findOne({ _id: new ObjectId(String(payload.sid)) })
    if (!session || session.revoked || session.expires_at < new Date()) return null
    const user = await (await usersDbFor(session)).collection('users').findOne({ _id: session.user_id }, { projection: { role: 1, full_name: 1, email: 1, maintenance_bypass: 1, is_archived: 1 } })
    if (!user || user.is_archived) return null
    return { session, user }
  } catch { return null }
}

// For routes keyed by an email address (?email=... or body.email): the caller must either be that
// same person, or hold one of `staffRoles`. Stops one signed-in user reading another's records
// just by changing the email in the URL. Returns the session context, or null after sending 401/403.
export async function requireSelfOrRoles(req, res, email, staffRoles = ['Owner', 'Super Admin']) {
  const ctx = await requireSession(req, res)
  if (!ctx) return null
  const same = String(ctx.user.email || '').trim().toLowerCase() === String(email || '').trim().toLowerCase()
  if (!same && !staffRoles.includes(ctx.user.role)) {
    res.status(403).json({ error: 'You do not have access to this.', code: 'FORBIDDEN' })
    return null
  }
  return ctx
}
