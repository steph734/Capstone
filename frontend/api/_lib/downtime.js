// System downtime: collection access, lazy state changes, the server-side gate and the notice dispatcher.
// Collection `system_downtimes` (see downtimePlan.js for the rules, routes/system.js for the endpoints).
//
// Time model (all UTC in the database, shown in Asia/Manila by the clients):
//   scheduled  -> startAt in the future
//   active     -> set the moment startAt passes (done lazily here; the cron is a safety net).
//                 "Start now" makes it active at once with startAt = now + 5 minutes so people still get the countdown.
//   The system is DOWN only while status is "active" AND now >= startAt. It does not reopen at endAt (the Super Admin
//   brings it back online), but if nobody does, it auto-expires AUTO_EXPIRE_MS after endAt: status becomes completed
//   with autoExpired: true and a warning goes to the Audit Logs.
//
// While it is down EVERY role is blocked (the audience only decides who is notified), except Super Admins, accounts with
// users.maintenance_bypass: true (the test accounts) and sessions inside the 5-minute grace. Nobody is signed out: the
// gate (maintenanceGate.js) answers 503 and the browser shows the maintenance screen over the page.
import { ObjectId } from 'mongodb'
import { sendEmail } from './brevo.js'
import { audit } from './noteAccess.js'
import { GRACE_MS, RECENT_MS, PLAN_LABELS, AUTO_EXPIRE_MS, BYPASS_ROLES, rolesFor } from './downtimePlan.js'

export const COL = 'system_downtimes'
const EMAIL_KEYS = new Set(['now', 'week', 'h24'])
const NOTIFY_KEYS = new Set(['now', 'week', 'h24', 'h1', 'm15'])

let indexed = false
export async function ensureIndexes(db) {
  if (indexed) return
  const col = db.collection(COL)
  await col.createIndex({ status: 1, startAt: 1 })
  await col.createIndex({ createdAt: -1 })
  indexed = true // only after both succeeded: a failed attempt is retried by the next request
}

export const oid = (v) => { try { return new ObjectId(String(v)) } catch { return null } }

// ── current downtime + lazy transition ───────────────────────────────────────
// Cached for 10 s per container, so the gate in front of every route does not read the database on each request.
// Every Super Admin change calls invalidate(), so on the instance that made it the change applies at once.
const CACHE_MS = 10000
let memo = { at: 0, doc: undefined }
export const invalidate = () => { memo = { at: 0, doc: undefined } }

const expiresAt = (dt) => dt.endAt.getTime() + AUTO_EXPIRE_MS
// A PAUSED downtime (pausedAt set by the Super Admin's "Pause") is not down: everyone can use TherapyPro again until it
// is resumed. On resume the planned end moves later by the time spent paused (routes/system.js).
export const isPaused = (dt) => !!dt && dt.status === 'active' && !!dt.pausedAt
export const isDown = (dt, now = new Date()) => !!dt && dt.status === 'active' && !dt.pausedAt && dt.startAt.getTime() <= now.getTime() && now.getTime() < expiresAt(dt)

async function systemAudit(db, dt, action, description, meta = {}) {
  await audit(db, { user: { _id: dt.createdBy || null }, role: 'System', action, meta: { downtime_id: String(dt._id), ...meta }, description }).catch((e) => console.error(`downtime audit ${action} failed:`, e.message))
}

// The one scheduled-or-active downtime (or null). Flips scheduled -> active once startAt has passed, and ends one that
// ran AUTO_EXPIRE_MS past its planned end without anybody bringing the system back online.
export async function getCurrent(db, { fresh = false } = {}) {
  const now = new Date()
  if (!fresh && memo.doc !== undefined && now.getTime() - memo.at < CACHE_MS) return memo.doc
  await ensureIndexes(db)
  const col = db.collection(COL)
  let dt = await col.findOne({ status: { $in: ['scheduled', 'active'] } })
  if (dt && dt.status === 'scheduled' && dt.startAt.getTime() <= now.getTime()) {
    const flipped = await col.findOneAndUpdate({ _id: dt._id, status: 'scheduled' }, { $set: { status: 'active', startedAt: dt.startedAt || now, updatedAt: now } }, { returnDocument: 'after' })
    if (flipped) await systemAudit(db, flipped, 'downtime_started', `System maintenance "${dt.title}" started. Everyone except Super Admins and test accounts sees the maintenance screen.`)
    dt = flipped || (await col.findOne({ _id: dt._id }))
  }
  if (dt && dt.status === 'active' && !dt.pausedAt && now.getTime() >= expiresAt(dt)) {
    // Failsafe: nobody finished it. Treat it as over so people are not locked out forever, and warn in the Audit Logs.
    const r = await col.updateOne({ _id: dt._id, status: 'active' }, { $set: { status: 'completed', autoExpired: true, actualEndAt: now, updatedAt: now } })
    if (r.modifiedCount) await endScopedForDowntime(db, dt._id)
    if (r.modifiedCount) await systemAudit(db, dt, 'maintenance_auto_expired', `WARNING: System maintenance "${dt.title}" was never brought back online. It ended automatically 30 minutes after its planned end (${dt.endAt.toISOString()}).`, { planned_end: dt.endAt.toISOString() })
    dt = null
  }
  memo = { at: now.getTime(), doc: dt || null }
  return dt || null
}

// View-as / module / sandbox sessions opened during a maintenance window end with it (imported lazily: viewAs.js
// imports session.js, which must not load before this module is ready).
export async function endScopedForDowntime(db, downtimeId) {
  try {
    const { endScoped } = await import('./viewAs.js')
    await endScoped(db, { during_downtime_id: downtimeId }, 'expired')
  } catch (e) { console.error('ending view-as sessions failed:', e.message) }
}

// What test accounts may do during maintenance: 'readonly' (default, also for new installs) or 'write'.
// One setting for every update, on the clinic settings document. Cached 10 s; the Super Admin's change clears it.
export const BYPASS_MODES = ['readonly', 'write']
let modeMemo = { at: 0, mode: null }
export const invalidateBypassMode = () => { modeMemo = { at: 0, mode: null } }
export async function getBypassMode(db) {
  if (modeMemo.mode && Date.now() - modeMemo.at < CACHE_MS) return modeMemo.mode
  let mode = 'readonly'
  try {
    const doc = await db.collection('clinic_settings').findOne({ _id: 'clinic' }, { projection: { maintenance_bypass_mode: 1 } })
    if (BYPASS_MODES.includes(doc?.maintenance_bypass_mode)) mode = doc.maintenance_bypass_mode
  } catch (e) { console.error('bypass mode read failed (read-only is used):', e.message) }
  modeMemo = { at: Date.now(), mode }
  return mode
}

// Who gets through while the system is down. `user` is a users document (or a Mongoose user), `session` a sessions document.
//   open    - nothing is down             super  - Super Admin
//   bypass  - a maintenance test account  grace  - inside the 5-minute grace for an upload / payment / game
//   blocked - everyone else
// `bypassMode` = getBypassMode(); anything but 'write' means read-only (the safe default).
export function accessFor(dt, user, session = null, now = new Date(), bypassMode = 'readonly') {
  if (!isDown(dt, now)) return { access: 'open' }
  if (user?.role === 'Super Admin') return { access: 'super', dt }
  // A view-as / module / sandbox session started by a Super Admin (viewAs.js checks the actor on every request).
  if (session?.scope?.actor_id) return { access: 'super', dt, scoped: true }
  if (user && user.maintenance_bypass === true && BYPASS_ROLES.includes(user.role) && !user.is_archived) return { access: 'bypass', dt, readOnly: bypassMode !== 'write' }
  if (session?.downtime_grace_until && new Date(session.downtime_grace_until).getTime() > now.getTime()) return { access: 'grace', dt }
  return { access: 'blocked', dt }
}
export async function maintenanceFor(db, user, session = null) {
  const dt = await getCurrent(db)
  return accessFor(dt, user, session, new Date(), isDown(dt) ? await getBypassMode(db) : 'readonly')
}

// Used by the sign-in routes after the password was checked: the downtime that blocks this person, or null.
export async function blockingFor(db, user, session = null) {
  const m = await maintenanceFor(db, user, session)
  return m.access === 'blocked' ? m.dt : null
}

// Written after a successful sign-in: every Super Admin or test-account sign-in during maintenance is in the Audit Logs.
export async function logMaintenanceSignIn(db, user, ip) {
  try {
    const m = await maintenanceFor(db, user)
    if (m.access !== 'bypass' && m.access !== 'super') return
    const who = m.access === 'bypass' ? `${user.role} test account` : 'Super Admin'
    await audit(db, { user, action: 'maintenance_signin', ip, meta: { tag: 'during maintenance', downtime_id: String(m.dt._id), access: m.access }, description: `${user.full_name || who} (${who}) signed in during maintenance.` })
  } catch (e) { console.error('maintenance sign-in audit failed:', e.message) }
}

const iso0 = (d) => (d ? new Date(d).toISOString() : null)
export const downtimeBody = (dt) => ({
  maintenance: true, title: dt.title, message: dt.message || 'TherapyPro is being updated. Your data is safe.', ends_at: iso0(dt.endAt), endsAt: iso0(dt.endAt),
  // older clients read these
  error: 'TherapyPro is down for scheduled maintenance. Please try again later.', code: 'SYSTEM_DOWNTIME', endAt: dt.endAt,
})

// GET /api/maintenance/status: only the active flag, title, start, end and message. Nothing about who is exempt.
export async function publicMaintenanceStatus(db) {
  const dt = await getCurrent(db)
  return { active: isDown(dt), title: dt?.title || null, start: iso0(dt?.startAt), end: iso0(dt?.endAt), message: dt?.message || null }
}

// ── serializing ──────────────────────────────────────────────────────────────
const iso = (d) => (d ? new Date(d).toISOString() : null)
export const planOut = (plan = []) => plan.map((p) => ({ key: p.key, label: PLAN_LABELS[p.key], sendAt: iso(p.sendAt), status: p.status, sentAt: iso(p.sentAt), skipReason: p.skipReason || null }))

export function publicOut(dt) {
  return {
    id: String(dt._id), title: dt.title, message: dt.message, startAt: iso(dt.startAt), endAt: iso(dt.endAt),
    releaseNotes: dt.releaseNotes || [], audience: dt.audience, bannerNow: dt.reminders?.bannerNow !== false,
    status: dt.status, startedEarly: !!dt.startedEarly,
    paused: isPaused(dt), pausedAt: iso(dt.pausedAt),
  }
}
export function adminOut(dt) {
  return {
    ...publicOut(dt), reminders: dt.reminders, plan: planOut(dt.plan), checklist: dt.checklist || {}, notifyOnCancel: !!dt.notifyOnCancel,
    createdAt: iso(dt.createdAt), updatedAt: iso(dt.updatedAt), startedAt: iso(dt.startedAt), sessionsEnded: dt.sessionsEnded || 0,
    actualEndAt: iso(dt.actualEndAt), cancelledAt: iso(dt.cancelledAt),
    type: dt.type || 'app_update', bypassReadOnly: dt.bypassReadOnly === true, autoExpiresAt: iso(dt.endAt.getTime() + AUTO_EXPIRE_MS),
    pauseReason: dt.pausedAt ? dt.pauseReason || '' : null, pausedTotalMs: dt.pausedTotalMs || 0, pauses: (dt.pauses || []).map((p) => ({ from: iso(p.from), to: iso(p.to), reason: p.reason || '' })),
  }
}

// What GET status returns. Public: nothing here is specific to a person.
export async function buildStatus(db, { fresh = false } = {}) {
  const now = new Date()
  const dt = await getCurrent(db, { fresh })
  const col = db.collection(COL)
  const since = new Date(now.getTime() - RECENT_MS)
  const [ended, cancelled] = await Promise.all([
    dt ? null : col.findOne({ status: 'completed', actualEndAt: { $gt: since } }, { sort: { actualEndAt: -1 } }),
    dt ? null : col.findOne({ status: 'cancelled', notifyOnCancel: true, cancelledAt: { $gt: since } }, { sort: { cancelledAt: -1 } }),
  ])
  const plan = dt ? planOut(dt.plan) : []
  const next = plan.filter((p) => p.status === 'pending' && p.key !== 'now' && new Date(p.sendAt) > now).sort((a, b) => new Date(a.sendAt) - new Date(b.sendAt))[0] || null
  return {
    state: dt ? dt.status : 'none', serverTime: now.toISOString(),
    downtime: dt ? publicOut(dt) : null, plan, nextReminder: next ? { key: next.key, sendAt: next.sendAt } : null,
    recentlyEnded: ended ? { id: String(ended._id), title: ended.title, endedAt: iso(ended.actualEndAt), releaseNotes: ended.releaseNotes || [], audience: ended.audience } : null,
    cancelled: cancelled ? { id: String(cancelled._id), title: cancelled.title, startAt: iso(cancelled.startAt), audience: cancelled.audience } : null,
  }
}

// ── who gets told ────────────────────────────────────────────────────────────
// Pause / resume always tell everyone who uses the clinic: Owners, therapists and patients (guardians count as patients).
export const PAUSE_ROLES = ['Owner', 'Therapist', 'Patient', 'Guardian']
export async function notifyRoles(db, roles, { title, body }) {
  const people = await db.collection('users').find({ role: { $in: roles }, is_archived: { $ne: true }, email: { $type: 'string' } }, { projection: { email: 1, role: 1 } }).toArray()
  const now = new Date()
  const rows = people.map((u) => ({ recipient_email: String(u.email).toLowerCase(), type: 'system_downtime', title, body, link: null, read: false, created_at: now }))
  for (let i = 0; i < rows.length; i += 1000) await db.collection('notifications').insertMany(rows.slice(i, i + 1000), { ordered: false }).catch((e) => console.error('downtime pause notifications failed:', e.message))
  const by = (r) => people.filter((u) => (Array.isArray(r) ? r : [r]).includes(u.role)).length
  return { total: people.length, owners: by('Owner'), therapists: by('Therapist'), patients: by(['Patient', 'Guardian']) }
}

export async function recipients(db, audience) {
  const roles = rolesFor(audience)
  if (!roles.length) return []
  return db.collection('users').find({ role: { $in: roles }, is_archived: { $ne: true }, email: { $type: 'string' } }, { projection: { email: 1, full_name: 1, role: 1 } }).toArray()
}

export async function audienceCounts(db) {
  const rows = await db.collection('users').aggregate([{ $match: { is_archived: { $ne: true } } }, { $group: { _id: '$role', n: { $sum: 1 } } }]).toArray()
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]))
  return { owners: by.Owner || 0, therapists: by.Therapist || 0, patients: (by.Patient || 0) + (by.Guardian || 0) }
}

export async function onlineCounts(db, idleLimitMs) {
  const now = new Date()
  const rows = await db.collection('sessions').aggregate([
    { $match: { revoked: { $ne: true }, expires_at: { $gt: now }, last_seen: { $gt: new Date(now.getTime() - idleLimitMs) } } },
    { $group: { _id: '$role', n: { $sum: 1 } } },
  ]).toArray()
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]))
  return { owners: by.Owner || 0, therapists: by.Therapist || 0, patients: (by.Patient || 0) + (by.Guardian || 0), superAdmins: by['Super Admin'] || 0 }
}

// ── notices ──────────────────────────────────────────────────────────────────
const MANILA = { timeZone: 'Asia/Manila' }
const fmtDate = (d) => new Date(d).toLocaleDateString('en-US', { ...MANILA, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const fmtTime = (d) => new Date(d).toLocaleTimeString('en-US', { ...MANILA, hour: 'numeric', minute: '2-digit', hour12: true })
export const whenText = (dt) => `${fmtDate(dt.startAt)}, ${fmtTime(dt.startAt)} - ${fmtTime(dt.endAt)} (Philippine Time)`

const HEADLINE = {
  now: (dt) => `Scheduled update: ${fmtDate(dt.startAt)}`,
  week: () => 'TherapyPro update planned next week',
  h24: () => 'TherapyPro update is tomorrow',
  h1: () => 'TherapyPro goes down in 1 hour',
  m15: () => 'TherapyPro goes down in 15 minutes',
}

// Writes the in-app notification (and, for the first three notices, the email) for one plan item.
// Failures are logged and never thrown: a mail outage must not block the schedule.
export async function dispatchNotice(db, dt, key) {
  if (!NOTIFY_KEYS.has(key)) return { notified: 0, emailed: 0 }
  const people = await recipients(db, dt.audience)
  if (!people.length) return { notified: 0, emailed: 0 }
  const title = HEADLINE[key](dt)
  const body = `${dt.message} ${whenText(dt)}.`
  const now = new Date()
  await db.collection('notifications').insertMany(people.map((u) => ({ recipient_email: String(u.email).toLowerCase(), type: 'system_downtime', title, body, link: null, read: false, created_at: now })), { ordered: false }).catch((e) => console.error('downtime notifications failed:', e.message))
  let emailed = 0
  if (EMAIL_KEYS.has(key)) {
    const html = `<p>${esc(dt.message)}</p><p><strong>When:</strong> ${esc(whenText(dt))}</p><p>Please save your work before then. You will be signed out automatically, and your data is safe.</p>`
    for (let i = 0; i < people.length; i += 10) {
      const results = await Promise.allSettled(people.slice(i, i + 10).map((u) => sendEmail({ to: u.email, toName: u.full_name, subject: title, html, plain: `${dt.message}\nWhen: ${whenText(dt)}` })))
      emailed += results.filter((r) => r.status === 'fulfilled').length
    }
  }
  return { notified: people.length, emailed }
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Marks a plan item sent (exactly once, even if the cron and a request race) and then sends it.
export async function claimAndDispatch(db, dt, key) {
  const now = new Date()
  const r = await db.collection(COL).updateOne({ _id: dt._id, plan: { $elemMatch: { key, status: 'pending' } } }, { $set: { 'plan.$.status': 'sent', 'plan.$.sentAt': now } })
  if (!r.matchedCount) return false
  await dispatchNotice(db, dt, key).catch((e) => console.error(`downtime notice ${key} failed:`, e.message))
  return true
}

// The cron body: send what is due, skip what is long overdue (never sent late), keep the state fresh.
export async function runDue(db) {
  const now = new Date()
  const dt = await getCurrent(db, { fresh: true })
  const out = { sent: [], skipped: [] }
  if (!dt || dt.status !== 'scheduled') return out
  for (const p of dt.plan || []) {
    if (p.status !== 'pending' || p.sendAt.getTime() > now.getTime()) continue
    if (now.getTime() - p.sendAt.getTime() > 10 * 60 * 1000 && p.key !== 'now') {
      await db.collection(COL).updateOne({ _id: dt._id, plan: { $elemMatch: { key: p.key, status: 'pending' } } }, { $set: { 'plan.$.status': 'skipped', 'plan.$.skipReason': 'Missed (not sent late)' } })
      out.skipped.push(p.key)
    } else if (await claimAndDispatch(db, dt, p.key)) out.sent.push(p.key)
  }
  return out
}

export { GRACE_MS }
