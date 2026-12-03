// Super Admin module access (Open modules page). Three kinds of SCOPED session, all started only by a Super Admin
// (routes/super-admin.js) and all a normal `sessions` row with a `scope` field, so every existing route works unchanged:
//
//   module   Owner module with live data. The session belongs to the Super Admin; routes see role 'Owner'
//            (all branches, aggregated). Always read-only.
//   view_as  One real user's account (Patient, Therapist, Owner, Manager; never a Super Admin). Read-only by default;
//            write mode needs a second confirmation (and a typed one for a minor) and is flagged in the audit log.
//   sandbox  A module on the demo database (therapypro_sandbox, see mongo.js and sandboxSeed.cjs). Writes are allowed
//            there and never reach production.
//
// Every one lasts at most 30 minutes, is tracked in `view_as_sessions` (TTL: expires_at + 7 days) and is written to the
// audit log when it starts, when it ends and for every write. scopeGuard() below enforces the rules on the SERVER:
// read-only is a 423, the hard blocks are a 403 { blockedInViewAs: true }, and outbound email / SMS is muted.
import { ObjectId } from 'mongodb'
import { getProdDb } from './mongo.js'
import { signToken, verifyToken, getClientIp } from './session.js'
import { runWithContext } from './requestContext.js'

export const VIEW_AS_MS = 30 * 60 * 1000
export const COL = 'view_as_sessions'
export const SUBJECT_ROLES = ['Patient', 'Therapist', 'Owner', 'Manager']
export const MIN_REASON = 10

let indexed = false
export async function ensureViewAsIndexes(db) {
  if (indexed) return
  const col = db.collection(COL)
  await col.createIndex({ expires_at: 1 }, { expireAfterSeconds: 7 * 24 * 3600 }) // TTL: the row is kept 7 days after its end
  await col.createIndex({ actor_id: 1, started_at: -1 })
  await col.createIndex({ subject_id: 1, started_at: -1 })
  await col.createIndex({ session_id: 1 })
  indexed = true
}

const str = (v) => (v == null ? undefined : String(v))
// Audit entry for Super Admin access. `kind` is also the action, so the Audit Logs page lists it like any other.
export async function accessAudit(db, req, { kind, actor, subjectId, subjectRole, module, mode, reason, sessionId, description, extra = {} }) {
  try {
    const doc = {
      user_id: actor?._id || null, role: 'Super Admin', action: kind, kind, ip_address: req ? getClientIp(req) : 'server', created_at: new Date(),
      description, actor_id: actor?._id || null,
      ...(subjectId ? { subject_id: new ObjectId(String(subjectId)) } : {}),
      ...(module ? { module } : {}), ...(mode ? { mode } : {}), ...(reason ? { reason } : {}),
      ...(sessionId ? { session_id: String(sessionId) } : {}),
      meta: { ...(subjectRole ? { subject_role: subjectRole } : {}), ...(req ? { user_agent: String(req.headers?.['user-agent'] || '').slice(0, 200) } : {}), ...extra },
    }
    await db.collection('auditlogs').insertOne(doc)
  } catch (e) { console.error(`access audit ${kind} failed:`, e.message) }
}

const MODE_WORD = { readonly: 'Read-only', write: 'Can make changes', live_readonly: 'Live data, read-only', sandbox: 'Sandbox, demo data' }

// Starts a scoped session. `user` is the account the session belongs to (the subject; the Super Admin for 'module';
// a demo account for 'sandbox'). Returns { token, viewAsId, expiresAt }.
export async function startScoped(req, { actor, kind, user, role, mode, reason = '', module = null, downtimeId = null, minor = false }) {
  const db = await getProdDb()
  await ensureViewAsIndexes(db)
  const now = new Date()
  const expiresAt = new Date(now.getTime() + VIEW_AS_MS)
  const row = {
    kind, actor_id: actor._id, subject_id: user._id, subject_role: role, mode, started_at: now, expires_at: expiresAt,
    ip: getClientIp(req), user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300),
    ...(reason ? { reason } : {}), ...(module ? { module } : {}), ...(downtimeId ? { during_downtime_id: downtimeId } : {}), ...(minor ? { subject_minor: true } : {}),
  }
  const { insertedId: viewAsId } = await db.collection(COL).insertOne(row)
  const scope = { kind, mode, actor_id: actor._id, view_as_id: viewAsId, module: module || null, reason: reason || null, subject_role: role, minor: !!minor }
  const { insertedId: sid } = await db.collection('sessions').insertOne({
    user_id: user._id, role, email: user.email, mfa: false, created_at: now, last_seen: now, expires_at: expiresAt, revoked: false,
    ip: getClientIp(req), user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300), scope,
  })
  await db.collection(COL).updateOne({ _id: viewAsId }, { $set: { session_id: sid } })
  const token = signToken({ sid: String(sid), uid: String(user._id), exp: expiresAt.getTime(), actorId: String(actor._id), subjectId: String(user._id), mode, jti: String(viewAsId), ...(kind === 'sandbox' ? { sandbox: true } : {}) })
  const kindAudit = kind === 'view_as' ? 'view_as_start' : kind === 'sandbox' ? 'sandbox_open' : 'module_open'
  const what = kind === 'view_as' ? `Viewed as ${user.full_name} (${role})` : kind === 'sandbox' ? `Opened the ${module} module in the sandbox (demo data)` : `Opened the ${module} module with live data`
  await accessAudit(db, req, {
    kind: kindAudit, actor, subjectId: kind === 'module' ? null : user._id, subjectRole: role, module: module || role.toLowerCase(), mode, reason, sessionId: viewAsId,
    description: `${what}. ${MODE_WORD[mode] || mode}.${reason ? ` Reason: ${reason}` : ''}${kind === 'view_as' && mode === 'write' ? ' FLAGGED: write access.' : ''}`,
    extra: { flagged: mode === 'write', ...(minor ? { minor: true } : {}) },
  })
  return { token, viewAsId, expiresAt }
}

// Ends every open scoped session matching `filter` (session_id | actor_id | during_downtime_id | _id).
export async function endScoped(db, filter, endedBy, req = null) {
  await ensureViewAsIndexes(db)
  const q = { ended_at: { $exists: false } }
  if (filter.session_id) q.session_id = new ObjectId(String(filter.session_id))
  if (filter.actor_id) q.actor_id = new ObjectId(String(filter.actor_id))
  if (filter.during_downtime_id) q.during_downtime_id = new ObjectId(String(filter.during_downtime_id))
  if (filter._id) q._id = new ObjectId(String(filter._id))
  const rows = await db.collection(COL).find(q).limit(200).toArray()
  const now = new Date()
  for (const r of rows) {
    const done = await db.collection(COL).updateOne({ _id: r._id, ended_at: { $exists: false } }, { $set: { ended_at: now, ended_by: endedBy } })
    if (!done.modifiedCount) continue
    // sessions.revoked_reason is an enum (manual | idle | admin | expired); the exact reason stays on view_as_sessions.ended_by.
    const reason = endedBy === 'exit' ? 'manual' : endedBy === 'expired' ? 'expired' : 'admin'
    if (r.session_id) await db.collection('sessions').updateOne({ _id: r.session_id }, { $set: { revoked: true, revoked_at: now, revoked_reason: reason } })
    await accessAudit(db, req, {
      kind: 'view_as_end', actor: { _id: r.actor_id }, subjectId: r.kind === 'module' ? null : r.subject_id, subjectRole: r.subject_role, module: r.module, mode: r.mode, reason: r.reason, sessionId: r._id,
      description: `Ended ${r.kind === 'view_as' ? 'view-as' : r.kind === 'sandbox' ? 'sandbox' : 'module'} session (${endedBy}).`, extra: { ended_by: endedBy },
    })
  }
  return rows.length
}

// Sessions whose 30 minutes ran out are marked ended (the `sessions` row already stopped working at expires_at).
export async function expireStale(db) {
  await ensureViewAsIndexes(db)
  const rows = await db.collection(COL).find({ ended_at: { $exists: false }, expires_at: { $lte: new Date() } }, { projection: { _id: 1 } }).limit(100).toArray()
  for (const r of rows) await endScoped(db, { _id: r._id }, 'expired')
}

// ── the server-side rules ────────────────────────────────────────────────────
const READS = new Set(['GET', 'HEAD', 'OPTIONS'])
// Always reachable from a scoped session (to read its state, change its mode or leave it).
const SCOPE_OPEN = [/^\/api\/super-admin\/view-as\/(exit|current|mode)$/, /^\/api\/auth\/(logout|heartbeat)$/, /^\/api\/maintenance\/(status|me)$/, /^\/api\/health$/]
// Blocked even in write mode, in every kind of scoped session.
const ACCOUNT_BLOCKS = [
  /^\/api\/auth\/(change-password|reauth|send-reset-otp|verify-reset-otp)$/, /^\/api\/reset-password$/, /^\/api\/set-password\//,
  /^\/api\/profile(\/email-change)?$/, /^\/api\/me\/profile$/, // name / email / phone
]
const DELETE_ACCOUNT = /^\/api\/(employees|patients|users|admin\/users)(\/|$)/
// Blocked for live data (view_as / module): payment checks and anything that contacts the real person or moves XP.
const PAYMENT_BLOCKS = [
  /^\/api\/payments\/[^/]+\/(review|approve|reject|verify)$/, /^\/api\/appointments\/[^/]+\/payment\//, /^\/api\/therapist\/payments\/[^/]+\//,
  /^\/api\/admin\/subscription-payments\//, /^\/api\/owner\/invoices\/[^/]+\/mark-paid$/,
]
const PAYMENT_ACTIONS = new Set(['ownerVerifyPayment', 'ownerRejectPayment'])
const OUTBOUND_BLOCKS = [
  /^\/api\/(send-appointment-sms|send-appointment-confirmation|send-receipt|send-trial-reminder)$/, /^\/api\/owner\/invoices\/[^/]+\/(send|remind)$/,
  /^\/api\/patients\/[^/]+\/home-practice\/remind$/, /^\/api\/owner\/gamified\/notify$/, /^\/api\/appointments\/[^/]+\/emails/, /^\/api\/email[s]$/, /^\/api\/email[s]\//,
  /^\/api\/stream\//, /^\/api\/notifications/, /^\/api\/attendance\/scan$/,
]
const XP_BLOCKS = [/^\/api\/game-progress\//, /^\/api\/sessions\/[^/]+\/(complete|abandon)$/, /^\/api\/games\/[^/]+\/sessions$/, /^\/api\/patient\/onboarding\/complete$/, /^\/api\/pao(\/|$)/, /^\/api\/activities\//, /^\/api\/game-plans\/[^/]+\/events$/]

// Why a write is refused in this scope, or null. Exported for the tests.
export function blockReason(scope, method, path, query = {}) {
  if (READS.has(method)) return null
  if (ACCOUNT_BLOCKS.some((re) => re.test(path))) return 'Passwords, emails and phone numbers cannot be changed while viewing as someone else.'
  if (method === 'DELETE' && DELETE_ACCOUNT.test(path)) return 'Accounts cannot be deleted while viewing as someone else.'
  if (scope.kind === 'sandbox') return null // demo data: payments and messages are safe (and the mailer is muted)
  if (PAYMENT_BLOCKS.some((re) => re.test(path)) || (path === '/api/booking-flow' && PAYMENT_ACTIONS.has(String(query?.action || '')))) return 'Payment checks are never done from a view-as session.'
  if (OUTBOUND_BLOCKS.some((re) => re.test(path))) return 'Nothing that sends a message to the real person can be done from a view-as session.'
  if (XP_BLOCKS.some((re) => re.test(path))) return 'Games, XP and streaks are not changed from a view-as session.'
  return null
}
export const isReadOnly = (scope) => scope.kind === 'module' || (scope.kind === 'view_as' && scope.mode !== 'write')

export function recordIdOf(req, path) {
  const inPath = path.match(/[a-f0-9]{24}/i)
  if (inPath) return inPath[0]
  const v = [req.query?.id, req.body?.id, req.body?._id].find((x) => typeof x === 'string' && x.length > 0 && x.length <= 64)
  return v || null
}

// Installed in api/index.js after the maintenance gate. Ordinary sessions pass straight through (their token carries no
// actorId, so nothing is read from the database for them).
export async function scopeGuard(req, res, next) {
  try {
    const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path
    if (!path.startsWith('/api/')) return next()
    const header = String(req.headers?.authorization || '')
    let payload = null
    try { payload = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null } catch { payload = null }
    if (!payload?.actorId || !ObjectId.isValid(String(payload.sid))) return next()

    const db = await getProdDb()
    const session = await db.collection('sessions').findOne({ _id: new ObjectId(String(payload.sid)) })
    if (!session?.scope) return next() // revoked / expired: the route's own session check answers 401
    if (session.revoked || session.expires_at < new Date()) return next()
    const actor = await db.collection('users').findOne({ _id: session.scope.actor_id }, { projection: { role: 1, is_archived: 1, full_name: 1 } })
    if (!actor || actor.role !== 'Super Admin' || actor.is_archived) {
      await endScoped(db, { session_id: session._id }, 'revoked', req)
      return res.status(403).json({ error: 'This view is no longer allowed.', code: 'FORBIDDEN' })
    }
    const scope = { ...session.scope, session_id: session._id }
    const ctx = { scope }
    const go = () => runWithContext(ctx, () => next())

    if (SCOPE_OPEN.some((re) => re.test(path))) return go()
    if (path.startsWith('/api/super-admin/')) return res.status(403).json({ error: 'Exit the view first.', code: 'FORBIDDEN' })

    // Read-only first: in a read-only view every write is a 423. The hard blocks (403) apply on top in write mode and sandbox.
    if (!READS.has(req.method) && isReadOnly(scope)) {
      return res.status(423).json({ readOnly: true, error: scope.kind === 'module' ? 'Live module data is read-only. Use the sandbox to try changes.' : 'This is a read-only view. Nothing can be changed. Turn on "Allow changes" if you really need to.', code: 'READ_ONLY_VIEW' })
    }
    const blocked = blockReason(scope, req.method, path, req.query)
    if (blocked) return res.status(403).json({ blockedInViewAs: true, error: blocked, code: 'BLOCKED_IN_VIEW_AS' })
    if (!READS.has(req.method)) {
      res.on('finish', () => {
        const kind = scope.kind === 'sandbox' ? 'sandbox_write' : 'view_as_write'
        accessAudit(db, req, {
          kind, actor, subjectId: session.user_id, subjectRole: scope.subject_role, module: scope.module || scope.subject_role?.toLowerCase(), mode: scope.mode, reason: scope.reason, sessionId: scope.view_as_id,
          description: `${scope.kind === 'sandbox' ? 'Sandbox' : 'View-as'} write: ${req.method} ${path}${res.statusCode >= 400 ? ` (refused, ${res.statusCode})` : ''}.`,
          extra: { route: `${req.method} ${path}`, record_id: recordIdOf(req, path), status: res.statusCode, flagged: scope.kind === 'view_as' },
        })
      })
    }
    return go()
  } catch (err) {
    console.error('scope guard error:', err.message)
    return res.status(500).json({ error: 'Could not verify this view.' })
  }
}
export { str }
