// /api/system?action=...   (ONE handler for the whole System Downtime feature; see _lib/downtime.js)
//
//   GET   status           PUBLIC. What every browser polls. Cacheable for 15 s (add &fresh=1 to skip the cache).
//   GET   cron             Vercel cron (every minute), Bearer CRON_SECRET: sends due reminders, flips scheduled -> active.
//   POST  busy             a signed-in user with an upload/payment/game in progress asks for the 5-minute grace.
//   --- Super Admin only (403 for anyone else) ---
//   GET   current          the scheduled/active downtime with everything the admin page needs
//   GET   history          past downtimes (planned vs actual length, on time / ran over)
//   GET   online-count     signed-in users by role + account counts for "Who is notified"
//   POST  schedule         create
//   PATCH edit&id=         change a scheduled downtime
//   POST  start-now&id=    begin now (5-minute countdown first)
//   POST  cancel&id=       { notifyUsers }
//   POST  extend&id=       { minutes: 30 | 60 } moves endAt only
//   POST  end&id=          "Bring system back online" { checklist } (also while paused)
//   POST  pause&id=        { reason? } maintenance in progress -> paused: everyone can use the app; Owners, therapists, patients notified
//   POST  resume&id=       paused -> down again; endAt moves later by the paused time; the same people are notified
//   PATCH checklist&id=    { checklist }
//   GET   bypass-list      the maintenance test accounts, switched on and off, with slots used and the mode
//   GET   bypass-search&q= accounts that could be added (verified, active, not archived, allowed role, not listed yet)
//   POST  bypass-add       { userId } list and switch on (max MAX_BYPASS switched on)
//   POST  bypass-set       { userId, on } the switch (off: bypass ends now; during maintenance their sessions are signed out)
//   POST  bypass-remove    { userId } take off the list
//   POST  bypass-mode      { mode: 'readonly' | 'write' } what test accounts may do during maintenance (audited)
import { cleanupDrafts } from '../staffOnboarding.js'
import crypto from 'node:crypto'
import { ObjectId } from 'mongodb'
import { getMongo, getDb } from '../mongo.js'
import { requireSession, IDLE_LIMIT_MS } from '../session.js'
import { audit } from '../noteAccess.js'
import { healthTick } from '../health/collect.js'
import { fireRule } from '../health/security.js'
import { computePlan, validateSchedule, MAX_LENGTH_MS, GRACE_MS, MIN, MAX_BYPASS, BYPASS_ROLES } from '../downtimePlan.js'
import {
  COL, ensureIndexes, getCurrent, invalidate, buildStatus, adminOut, oid, isDown,
  claimAndDispatch, dispatchNotice, runDue, audienceCounts, onlineCounts, recipients, endScopedForDowntime,
  getBypassMode, invalidateBypassMode, BYPASS_MODES, isPaused, notifyRoles, PAUSE_ROLES,
} from '../downtime.js'

const CHECK_KEYS = ['deployed', 'adminChecked', 'therapistChecked', 'patientChecked', 'notesChecked']
const bad = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra })
const diff = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k] ?? null]))

async function record(ctx, action, description, meta) {
  try {
    await audit(ctx.db, { user: ctx.user, action, ip: ctx.ip, meta, description })
  } catch (e) { console.error('system downtime audit failed:', e.message) }
}

// ── maintenance test accounts ──
const BYPASS_PROJECTION = { full_name: 1, role: 1, email: 1, last_login: 1, is_verified: 1, status: 1, is_archived: 1 }
const isActive = (u) => String(u.status || '').toLowerCase() === 'active'
const eligible = (u) => !!u && BYPASS_ROLES.includes(u.role) && u.is_verified === true && isActive(u) && u.is_archived !== true
const bypassRow = (u) => ({ id: String(u._id), name: u.full_name, role: u.role, email: u.email, lastLogin: u.last_login ? new Date(u.last_login).toISOString() : null, eligible: eligible(u), on: u.maintenance_bypass === true })
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The list (switched on and off), how many slots are used and the read-only / can-make-changes mode.
async function bypassState(db) {
  const rows = await db.collection('users').find({ maintenance_bypass: { $in: [true, false] } }, { projection: { ...BYPASS_PROJECTION, maintenance_bypass: 1 } }).sort({ full_name: 1 }).limit(50).toArray()
  return { accounts: rows.map(bypassRow), used: rows.filter((u) => u.maintenance_bypass === true).length, max: MAX_BYPASS, mode: await getBypassMode(db) }
}
// While maintenance is on, an account that loses its bypass is signed out right away (its sessions would be refused anyway).
async function endBypassSessions(db, user) {
  if (!isDown(await getCurrent(db))) return 0
  const r = await db.collection('sessions').updateMany({ user_id: user._id, revoked: { $ne: true }, scope: { $exists: false } }, { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'admin' } })
  return r.modifiedCount
}

function secretOk(req) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = Buffer.from(String(req.headers.authorization || ''))
  const want = Buffer.from(`Bearer ${secret}`)
  return given.length === want.length && crypto.timingSafeEqual(given, want)
}

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  try {
    await getMongo()
    const db = await getDb()
    await ensureIndexes(db)

    // ── public ──
    if (action === 'status') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const fresh = req.query.fresh === '1'
      res.setHeader('Cache-Control', fresh ? 'no-store' : 'public, max-age=0, s-maxage=15, stale-while-revalidate=5')
      return res.status(200).json(await buildStatus(db, { fresh }))
    }
    if (action === 'cron') {
      if (!process.env.CRON_SECRET) return bad(res, 500, 'CRON_SECRET is not configured on the server.')
      if (!secretOk(req)) return bad(res, 401, 'Unauthorized.')
      const out = await runDue(db)
      await healthTick(db).catch((e) => console.error('healthTick failed:', e.message)) // same cron: health sample + alert rules
      await cleanupDrafts(db).catch((e) => console.error('draft cleanup failed:', e.message)) // staff documents uploaded but never attached
      return res.status(200).json({ ok: true, ...out })
    }

    // ── everything below needs a session ──
    const adminOnly = !['busy'].includes(action)
    const ctx = await requireSession(req, res, { idle: false, touch: false, roles: adminOnly ? ['Super Admin'] : undefined })
    if (!ctx) return
    res.setHeader('Cache-Control', 'no-store')

    if (action === 'busy') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const dt = await getCurrent(db)
      const now = Date.now()
      // Only inside the final countdown (or the grace itself): later than that the person has already been signed out.
      if (!dt || ctx.user.role === 'Super Admin' || now < dt.startAt.getTime() - 6 * MIN || now > dt.startAt.getTime() + GRACE_MS) return res.status(200).json({ ok: true, graceUntil: null })
      const until = new Date(dt.startAt.getTime() + GRACE_MS)
      await db.collection('sessions').updateOne({ _id: ctx.session._id }, { $set: { downtime_grace_until: until } })
      return res.status(200).json({ ok: true, graceUntil: until.toISOString() })
    }

    if (action === 'current') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const dt = await getCurrent(db, { fresh: true })
      return res.status(200).json({ serverTime: new Date().toISOString(), downtime: dt ? adminOut(dt) : null })
    }
    if (action === 'history') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const rows = await db.collection(COL).find({ status: { $in: ['completed', 'cancelled'] } }).sort({ startAt: -1 }).limit(20).toArray()
      return res.status(200).json({ history: rows.map(historyRow) })
    }
    if (action === 'online-count') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const [online, accounts] = await Promise.all([onlineCounts(db, IDLE_LIMIT_MS), audienceCounts(db)])
      return res.status(200).json({ online, accounts })
    }

    // ── maintenance test accounts (Super Admin only, like everything below) ──
    // users.maintenance_bypass: true = listed and allowed, false = listed but switched off, missing = not listed.
    if (action === 'bypass-list') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      return res.status(200).json(await bypassState(db))
    }
    if (action === 'bypass-search') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const q = String(req.query.q || '').trim().slice(0, 60)
      if (q.length < 2) return res.status(200).json({ results: [] })
      const re = new RegExp(escapeRe(q), 'i')
      const rows = await db.collection('users').find({
        $or: [{ full_name: re }, { email: re }, { username: re }], role: { $in: BYPASS_ROLES }, is_verified: true,
        is_archived: { $ne: true }, status: { $in: ['Active', 'active'] }, maintenance_bypass: { $exists: false }, // not Super Admin, not already listed
      }, { projection: BYPASS_PROJECTION }).sort({ full_name: 1 }).limit(8).toArray()
      return res.status(200).json({ results: rows.map(bypassRow) })
    }
    // add { userId } = list and switch on · set { userId, on } = the switch · remove { userId } = take off the list
    if (action === 'bypass-add' || action === 'bypass-set' || action === 'bypass-remove') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const userId = String(req.body?.userId || '')
      const on = action === 'bypass-add' ? true : action === 'bypass-remove' ? false : req.body?.on
      if (!ObjectId.isValid(userId) || typeof on !== 'boolean') return bad(res, 422, 'Choose an account.')
      const users = db.collection('users')
      const target = await users.findOne({ _id: new ObjectId(userId) }, { projection: { ...BYPASS_PROJECTION, maintenance_bypass: 1 } })
      if (!target) return bad(res, 404, 'That account was not found.')
      if (target.role === 'Super Admin') return bad(res, 422, 'Super Admins can always sign in during maintenance. They do not need to be a test account.')
      if (action === 'bypass-set' && target.maintenance_bypass === undefined) return bad(res, 404, 'That account is not a test account.')
      const meta = { target_user_id: String(target._id), target_role: target.role, changed_by: String(ctx.user._id) }

      if (action === 'bypass-remove') {
        if (target.maintenance_bypass !== undefined) {
          await users.updateOne({ _id: target._id }, { $unset: { maintenance_bypass: '' } })
          const ended = await endBypassSessions(db, target)
          await record(ctx, 'maintenance_bypass_removed', `Removed ${target.full_name} (${target.role}) from the maintenance test accounts${ended ? ` and signed out ${ended} session(s)` : ''}.`, meta)
        }
      } else if (on) {
        if (!eligible(target)) return bad(res, 422, 'Only verified, active, non-archived Therapist, Patient, Owner or Manager accounts can be test accounts.')
        if (target.maintenance_bypass !== true) {
          if ((await users.countDocuments({ maintenance_bypass: true })) >= MAX_BYPASS) return bad(res, 409, `All ${MAX_BYPASS} slots are used. Switch one off first.`, { code: 'SLOTS_FULL' })
          await users.updateOne({ _id: target._id }, { $set: { maintenance_bypass: true } })
          // Two at the same moment could both pass the count above: undo ours if the limit is now exceeded.
          if ((await users.countDocuments({ maintenance_bypass: true })) > MAX_BYPASS) {
            await users.updateOne({ _id: target._id }, target.maintenance_bypass === false ? { $set: { maintenance_bypass: false } } : { $unset: { maintenance_bypass: '' } })
            return bad(res, 409, `All ${MAX_BYPASS} slots are used. Switch one off first.`, { code: 'SLOTS_FULL' })
          }
          await record(ctx, target.maintenance_bypass === false ? 'maintenance_bypass_on' : 'maintenance_bypass_added', target.maintenance_bypass === false ? `Allowed ${target.full_name} (${target.role}) to sign in during maintenance again.` : `Made ${target.full_name} (${target.role}) a maintenance test account.`, meta)
        }
      } else if (target.maintenance_bypass === true) {
        // Switched off: no bypass from now on, and during maintenance their open sessions end at once.
        await users.updateOne({ _id: target._id }, { $set: { maintenance_bypass: false } })
        const ended = await endBypassSessions(db, target)
        await record(ctx, 'maintenance_bypass_off', `Switched off maintenance access for ${target.full_name} (${target.role})${ended ? ` and signed out ${ended} session(s)` : ''}.`, meta)
      }
      return res.status(200).json(await bypassState(db))
    }
    if (action === 'bypass-mode') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const mode = req.body?.mode
      if (!BYPASS_MODES.includes(mode)) return bad(res, 422, 'Choose Read-only or Can make changes.')
      const before = await getBypassMode(db)
      if (before !== mode) {
        await db.collection('clinic_settings').updateOne({ _id: 'clinic' }, { $set: { maintenance_bypass_mode: mode, updated_at: new Date() } }, { upsert: true })
        invalidateBypassMode()
        await record(ctx, 'maintenance_bypass_mode', `Test accounts during maintenance: ${mode === 'write' ? 'Can make changes' : 'Read-only'}.`, { before: { mode: before }, after: { mode }, changed_by: String(ctx.user._id) })
      }
      return res.status(200).json(await bypassState(db))
    }

    // ── writes ──
    const now = new Date()
    const col = db.collection(COL)

    if (action === 'schedule') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const { fields, value } = validateSchedule(req.body || {}, { now })
      if (Object.keys(fields).length) return bad(res, 422, Object.values(fields)[0], { fields })
      if (await col.findOne({ status: { $in: ['scheduled', 'active'] } }, { projection: { _id: 1 } })) return bad(res, 409, 'There is already a downtime scheduled or in progress. Cancel or finish it first.')
      const doc = {
        ...value, status: 'scheduled', plan: computePlan({ startAt: value.startAt, now, reminders: value.reminders }),
        checklist: Object.fromEntries(CHECK_KEYS.map((k) => [k, false])), notifyOnCancel: false,
        createdBy: ctx.user._id, createdAt: now, updatedAt: now, startedAt: null, startedEarly: false, sessionsEnded: 0, actualEndAt: null, endedBy: null, cancelledAt: null, cancelledBy: null,
      }
      const { insertedId } = await col.insertOne(doc)
      invalidate()
      const saved = await col.findOne({ _id: insertedId })
      await claimAndDispatch(db, saved, 'now') // the first notice goes out immediately
      await record(ctx, 'downtime_scheduled', `Scheduled system downtime "${value.title}" for ${value.startAt.toISOString()}.`, { id: String(insertedId), after: diff(value, ['title', 'startAt', 'endAt', 'audience', 'reminders']) })
      return res.status(201).json({ downtime: adminOut(await col.findOne({ _id: insertedId })) })
    }

    // The rest act on an existing downtime.
    const id = oid(req.query.id)
    const dt = id ? await col.findOne({ _id: id }) : null
    if (!dt) return bad(res, 404, 'That downtime was not found.')

    if (action === 'edit') {
      if (req.method !== 'PATCH' && req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (dt.status !== 'scheduled') return bad(res, 409, 'Only a scheduled downtime can be edited.')
      const input = { title: dt.title, message: dt.message, releaseNotes: dt.releaseNotes, startAt: dt.startAt, endAt: dt.endAt, audience: dt.audience, reminders: dt.reminders, type: dt.type, bypassReadOnly: dt.bypassReadOnly, ...(req.body || {}) }
      const { fields, value } = validateSchedule(input, { now, keepStartAt: dt.startAt })
      if (Object.keys(fields).length) return bad(res, 422, Object.values(fields)[0], { fields })
      const plan = computePlan({ startAt: value.startAt, now, reminders: value.reminders, existing: dt.plan })
      const keys = ['title', 'message', 'releaseNotes', 'startAt', 'endAt', 'audience', 'reminders', 'type', 'bypassReadOnly']
      await col.updateOne({ _id: dt._id, status: 'scheduled' }, { $set: { ...value, plan, updatedAt: now } })
      invalidate()
      await record(ctx, 'downtime_edited', `Edited system downtime "${value.title}".`, { id: String(dt._id), before: diff(dt, keys), after: diff(value, keys) })
      return res.status(200).json({ downtime: adminOut(await col.findOne({ _id: dt._id })) })
    }

    if (action === 'start-now') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (dt.status !== 'scheduled') return bad(res, 409, 'Only a scheduled downtime can be started early.')
      const startAt = new Date(now.getTime() + GRACE_MS) // everyone still gets the 5-minute countdown
      const length = Math.min(dt.endAt.getTime() - dt.startAt.getTime(), MAX_LENGTH_MS)
      const plan = (dt.plan || []).map((p) => (p.status !== 'pending' ? p : p.key === 'countdown' ? { ...p, sendAt: now, status: 'sent', sentAt: now } : { ...p, status: 'skipped', skipReason: 'Started early' }))
      await col.updateOne({ _id: dt._id, status: 'scheduled' }, { $set: { status: 'active', startedEarly: true, startedAt: now, startAt, endAt: new Date(startAt.getTime() + length), plan, updatedAt: now } })
      invalidate()
      const after = await col.findOne({ _id: dt._id })
      await dispatchNotice(db, { ...after, message: 'TherapyPro is starting its update in 5 minutes. Save your work now.' }, 'm15').catch(() => {})
      await fireRule(db, 'downtime_change', 'Scheduled downtime is starting', `"${dt.title}" is starting in 5 minutes.`).catch(() => {})
      await record(ctx, 'downtime_started_early', `Started system downtime "${dt.title}" early.`, { id: String(dt._id), before: diff(dt, ['startAt', 'endAt']), after: diff(after, ['startAt', 'endAt']) })
      return res.status(200).json({ downtime: adminOut(after) })
    }

    if (action === 'cancel') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (isPaused(dt)) return bad(res, 409, 'The maintenance is paused. Resume it or bring the system back online instead.')
      if (!(dt.status === 'scheduled' || (dt.status === 'active' && !isDown(dt, now)))) return bad(res, 409, dt.status === 'active' ? 'The downtime has already started. Bring the system back online instead.' : 'This downtime is already finished.')
      const notify = req.body?.notifyUsers === true
      const plan = (dt.plan || []).map((p) => (p.status === 'pending' ? { ...p, status: 'skipped', skipReason: 'Cancelled' } : p))
      await col.updateOne({ _id: dt._id }, { $set: { status: 'cancelled', cancelledAt: now, cancelledBy: ctx.user._id, notifyOnCancel: notify, plan, updatedAt: now } })
      invalidate()
      if (notify) {
        const people = await recipients(db, dt.audience)
        if (people.length) await db.collection('notifications').insertMany(people.map((u) => ({ recipient_email: String(u.email).toLowerCase(), type: 'system_downtime', title: 'Update cancelled', body: 'The scheduled TherapyPro update will not happen. Nothing changes for you.', link: null, read: false, created_at: now })), { ordered: false }).catch(() => {})
      }
      await record(ctx, 'downtime_cancelled', `Cancelled system downtime "${dt.title}"${notify ? ' and told users' : ''}.`, { id: String(dt._id), before: { status: dt.status }, after: { status: 'cancelled', notifyOnCancel: notify } })
      return res.status(200).json({ downtime: adminOut(await col.findOne({ _id: dt._id })) })
    }

    if (action === 'extend') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const minutes = Number(req.body?.minutes)
      if (minutes !== 30 && minutes !== 60) return bad(res, 422, 'Extend by 30 or 60 minutes.', { fields: { minutes: 'Extend by 30 or 60 minutes.' } })
      if (dt.status !== 'active' && dt.status !== 'scheduled') return bad(res, 409, 'This downtime is already finished.')
      const endAt = new Date(dt.endAt.getTime() + minutes * MIN)
      if (endAt.getTime() - dt.startAt.getTime() > MAX_LENGTH_MS) return bad(res, 422, 'Downtime can be at most 24 hours long.', { fields: { endAt: 'Downtime can be at most 24 hours long.' } })
      await col.updateOne({ _id: dt._id }, { $set: { endAt, updatedAt: now } })
      invalidate()
      await record(ctx, 'downtime_extended', `Extended system downtime "${dt.title}" by ${minutes} minutes.`, { id: String(dt._id), before: { endAt: dt.endAt }, after: { endAt } })
      return res.status(200).json({ downtime: adminOut(await col.findOne({ _id: dt._id })) })
    }

    // Pause: the maintenance stops for now and everyone can use TherapyPro again; Owners, therapists and patients get a
    // notification. Resume: the maintenance continues, the planned end moves later by the time spent paused, and they
    // are told again. While paused the auto-expiry clock does not run.
    if (action === 'pause') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (isPaused(dt)) return bad(res, 409, 'The maintenance is already paused.')
      if (!isDown(dt, now)) return bad(res, 409, 'Only maintenance that is in progress can be paused.')
      const reason = String(req.body?.reason || '').trim().slice(0, 200)
      const r = await col.updateOne({ _id: dt._id, status: 'active', pausedAt: { $in: [null] } }, { $set: { pausedAt: now, pausedBy: ctx.user._id, pauseReason: reason, updatedAt: now } })
      if (!r.modifiedCount) return bad(res, 409, 'The maintenance is already paused.')
      invalidate()
      const notified = await notifyRoles(db, PAUSE_ROLES, {
        title: 'TherapyPro is available again',
        body: `The update "${dt.title}" is paused, so you can sign in and use TherapyPro now.${reason ? ` ${reason}` : ''} We will let you know before it continues.`,
      })
      await record(ctx, 'downtime_paused', `Paused system downtime "${dt.title}"${reason ? ` (${reason})` : ''}; notified ${notified.total} users.`, { id: String(dt._id), reason, notified })
      return res.status(200).json({ downtime: adminOut(await col.findOne({ _id: dt._id })), notified })
    }

    if (action === 'resume') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (!isPaused(dt)) return bad(res, 409, 'The maintenance is not paused.')
      const pausedMs = Math.max(0, now.getTime() - dt.pausedAt.getTime())
      const endAt = new Date(dt.endAt.getTime() + pausedMs) // paused time does not use up the maintenance window
      const r = await col.updateOne(
        { _id: dt._id, status: 'active', pausedAt: dt.pausedAt },
        { $set: { pausedAt: null, pausedBy: null, pauseReason: null, endAt, pausedTotalMs: (dt.pausedTotalMs || 0) + pausedMs, updatedAt: now }, $push: { pauses: { from: dt.pausedAt, to: now, reason: dt.pauseReason || '', by: dt.pausedBy || null } } },
      )
      if (!r.modifiedCount) return bad(res, 409, 'The maintenance is not paused.')
      invalidate()
      const after = await col.findOne({ _id: dt._id })
      const fmt = (d) => new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })
      const notified = await notifyRoles(db, PAUSE_ROLES, {
        title: 'TherapyPro update is continuing',
        body: `The update "${dt.title}" has resumed. TherapyPro is unavailable until about ${fmt(endAt)} (Philippine Time). Your data is safe.`,
      })
      await record(ctx, 'downtime_resumed', `Resumed system downtime "${dt.title}" after ${Math.round(pausedMs / 60000)} min paused; planned end moved to ${endAt.toISOString()}; notified ${notified.total} users.`, { id: String(dt._id), before: { endAt: dt.endAt }, after: { endAt }, pausedMs, notified })
      return res.status(200).json({ downtime: adminOut(after), notified })
    }

    if (action === 'checklist') {
      if (req.method !== 'PATCH' && req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (dt.status !== 'active') return bad(res, 409, 'The checklist is only used while the downtime is active.')
      const set = {}
      for (const k of CHECK_KEYS) if (typeof req.body?.checklist?.[k] === 'boolean') set[`checklist.${k}`] = req.body.checklist[k]
      await col.updateOne({ _id: dt._id }, { $set: { ...set, updatedAt: now } })
      return res.status(200).json({ downtime: adminOut(await col.findOne({ _id: dt._id })) })
    }

    if (action === 'end') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      if (dt.status !== 'active') return bad(res, 409, 'There is no downtime in progress.')
      if (!isDown(dt, now) && !isPaused(dt)) return bad(res, 409, 'The downtime has not started yet. Cancel it instead.')
      const checklist = { ...(dt.checklist || {}) }
      for (const k of CHECK_KEYS) if (typeof req.body?.checklist?.[k] === 'boolean') checklist[k] = req.body.checklist[k]
      if (!checklist.deployed || !checklist.adminChecked) return bad(res, 422, 'Tick "Update deployed" and "Super Admin login checked" first.', { fields: { checklist: 'Tick the first two checks first.' } })
      await col.updateOne({ _id: dt._id, status: 'active' }, { $set: { status: 'completed', checklist, actualEndAt: now, endedBy: ctx.user._id, updatedAt: now } })
      invalidate()
      await endScopedForDowntime(db, dt._id) // view-as / module / sandbox sessions opened during this maintenance end with it
      const done = await col.findOne({ _id: dt._id })
      await fireRule(db, 'downtime_change', 'Scheduled downtime ended', `"${dt.title}" is finished and the system is back online.`).catch(() => {})
      await record(ctx, 'downtime_ended', `Brought the system back online after "${dt.title}".`, { id: String(dt._id), before: { status: 'active', endAt: dt.endAt }, after: { status: 'completed', actualEndAt: now } })
      return res.status(200).json({ downtime: adminOut(done) })
    }

    return bad(res, 404, 'Unknown action.')
  } catch (err) {
    if (err?.code === 121) return res.status(422).json({ error: 'The downtime could not be saved because some fields are invalid.', fields: invalidFields(err) })
    console.error('system error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not complete that request.' })
  }
}

function invalidFields(err) {
  const rules = err?.errInfo?.details?.schemaRulesNotSatisfied || []
  const names = rules.flatMap((r) => (r.propertiesNotSatisfied || []).map((p) => p.propertyName)).filter(Boolean)
  return Object.fromEntries(names.map((n) => [n, 'This value is not accepted.']))
}

function historyRow(d) {
  const planned = d.endAt.getTime() - d.startAt.getTime()
  const base = { id: String(d._id), title: d.title, startAt: d.startAt.toISOString(), plannedMs: planned }
  if (d.status === 'cancelled') return { ...base, status: 'cancelled', actualMs: null, result: 'cancelled', overMs: 0 }
  const actual = d.actualEndAt ? Math.max(0, d.actualEndAt.getTime() - d.startAt.getTime()) : null
  const over = d.actualEndAt && d.actualEndAt.getTime() > d.endAt.getTime() ? d.actualEndAt.getTime() - d.endAt.getTime() : 0
  return { ...base, status: d.status, actualMs: actual, result: over > 0 ? 'ran_over' : 'on_time', overMs: over }
}

