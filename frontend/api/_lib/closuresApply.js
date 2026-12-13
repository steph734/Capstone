// Saving and removing a calendar exception for the owner (rules in closures.js).
//
// Saving: the exception(s) and every affected appointment change in ONE database transaction; the emails and notices go out
// only after it committed. Saving the same request twice changes nothing and sends nothing (the request id is stored).
// Appointments in a closed period become 'Reschedule Requested' with reason clinic_closed and a normal reschedule request
// (single-use link, 7 days), so the guardian picks a new time with the flow that already exists.
import { createHash } from 'node:crypto'
import { ObjectId } from 'mongodb'
import { slotKey, acquireSlotLock, releaseSlotLock, markAvailability, activeSlotFilter } from './bookingCore.js'
import { STATUS, COLL as REQ, EXPIRY_DAYS, sendRequestMail, context } from './reschedule.js'
import { audit } from './noteAccess.js'
import { notify } from './sessionRecommendations.js'
import { sendEmail } from './brevo.js'
import { fmtDate, fmtClock } from './rescheduleEmails.js'
import {
  COLL, REASONS, ClosureError, validateException, ensureCollection, affectedAppointments, overlapsClosed, openWindow, closedPeriods,
  fmtClock as clock, longDay, dayDate, manilaKey, hoursText,
} from './closures.js'

const DAY = 86400000
const LOCK_TTL_MS = 100 * 365 * 86400000
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(String(v)))

// The branches this person may change. Only the Owner writes; Super Admin can read (see the route).
export async function ownerBranches(db) {
  const rows = await db.collection('branchs').find({ status: { $ne: 'Archived' }, is_archived: { $ne: true } }, { projection: { branch_name: 1 } }).sort({ branch_name: 1 }).toArray()
  return rows.map((b) => ({ id: String(b._id), name: b.branch_name }))
}
export async function employeesOf(db, branchIds) {
  return (await db.collection('employees').find({ branch_id: { $in: branchIds.map(oid) } }, { projection: { _id: 1 } }).toArray()).map((e) => e._id)
}

// Runs fn inside a transaction when the database supports sessions; a plain run otherwise (tests use a fake database).
async function inTransaction(db, fn) {
  const client = db.client
  if (!client?.startSession) return fn(null)
  const session = client.startSession()
  try {
    let out
    await session.withTransaction(async () => { out = await fn(session) })
    return out
  } catch (err) {
    if (/Transaction numbers are only allowed|replica set/i.test(String(err.message))) throw new ClosureError(503, 'NO_TRANSACTIONS', 'The database cannot save this safely right now. Ask your administrator.')
    throw err
  } finally { await session.endSession() }
}

const closureText = (date, ex) => {
  const periods = closedPeriods(ex)
  if (!openWindow(ex)) return `The clinic is closed on ${longDay(date)}.`
  return `The clinic is closed ${periods.map((p) => `from ${clock(p.from)} to ${clock(p.to)}`).join(' and ')} on ${longDay(date)}.`
}
const listOf = (rows, names) => rows.map((a) => ({ id: String(a._id), time: a.start_time, end: a.end_time, patient: a.patient_name || 'Patient', therapist: a.therapist_name || '', status: a.status, branch: names?.get(String(a.employee_id)) || '' }))

// What would change, without changing it (the modal's orange card).
export async function previewClosure(db, input, { user }) {
  const v = validateException(input)
  if (v.error) throw new ClosureError(422, 'VALIDATION_ERROR', v.error, { fields: v.fields })
  const allowed = new Set((await ownerBranches(db)).map((b) => b.id))
  if (v.value.branchIds.some((b) => !allowed.has(b))) throw new ClosureError(403, 'FORBIDDEN_BRANCH', 'You can only change your own branches.')
  const ex = { type: v.value.type, open_from: v.value.openFrom, open_to: v.value.openTo }
  const rows = await affectedAppointments(db, { employeeIds: await employeesOf(db, v.value.branchIds), date: v.value.date, ex })
  void user
  return { affected: listOf(rows) }
}

// Appointments that were asked to move because of a closure and are now inside open hours again go back to what they were.
async function restoreAnswered(db, { employeeIds, date, ex, session }) {
  const open = await db.collection(REQ).find({ status: 'open', source: 'clinic_closure', closure_date: date, employee_id: { $in: employeeIds } }, { session }).toArray()
  const restored = []
  for (const r of open) {
    const appt = await db.collection('appointments').findOne({ _id: r.appointment_id }, { session })
    if (!appt || appt.status !== STATUS) continue
    if (overlapsClosed(ex, r.original_start, r.original_end)) continue // still closed at that time
    await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: { status: r.previous_status || 'Confirmed', updated_at: new Date() }, $unset: { reschedule_reason_code: '', reschedule_requested_by: '', clinic_closure_date: '' } }, { session })
    await db.collection(REQ).updateOne({ _id: r._id }, { $set: { status: 'cancelled', cancelled_at: new Date() }, $unset: { token_hash: '' } }, { session })
    restored.push({ request: r, appt })
  }
  return restored
}

// After the commit: take the slot back for restored appointments and tell the guardian.
async function afterRestore(db, restored) {
  let back = 0
  for (const { request: r, appt } of restored) {
    const date = dayDate(r.original_date)
    const key = slotKey(appt.employee_id, date, r.original_start)
    const clash = await db.collection('appointments').findOne(activeSlotFilter(appt.employee_id, date, r.original_start, new Date(), appt._id), { projection: { _id: 1 } })
    if (!clash && await acquireSlotLock(db, key, appt._id, LOCK_TTL_MS)) { await markAvailability(db, { ...appt, session_date: date, start_time: r.original_start }, true); back += 1 }
    const c = await context(db, appt)
    await notify(db, { email: c.guardianEmail, type: 'reschedule_cancelled', title: 'Your appointment stays as it was', body: `${fmtDate(r.original_date)} at ${fmtClock(r.original_start)} is confirmed again.`, link: '/appointments' })
  }
  return back
}

export async function saveClosure(db, { user, ip, input, requestId, send = sendEmail, now = new Date() }) {
  const v = validateException(input, { today: manilaKey(now) })
  if (v.error) throw new ClosureError(422, 'VALIDATION_ERROR', v.error, { fields: v.fields })
  const { date, type, openFrom, openTo, reasonCode, reasonText, branchIds, notify: asked } = v.value
  const branches = await ownerBranches(db)
  const names = new Map(branches.map((b) => [b.id, b.name]))
  if (branchIds.some((b) => !names.has(b))) throw new ClosureError(403, 'FORBIDDEN_BRANCH', 'You can only change your own branches.')
  const rid = String(requestId || '').slice(0, 64) || createHash('sha256').update(JSON.stringify([date, type, openFrom, openTo, branchIds.slice().sort()])).digest('hex')

  await ensureCollection(db)
  const existing = await db.collection(COLL).find({ date, branch_id: { $in: branchIds.map(oid) } }).toArray()
  if (existing.length === branchIds.length && existing.every((e) => e.last_request_id === rid)) {
    return { duplicate: true, date, type, affected: existing[0].affected_count || 0, emailed: 0 } // the same save again: nothing to do
  }

  const ex = { type, open_from: openFrom, open_to: openTo }
  const employeeIds = await employeesOf(db, branchIds)
  const text = closureText(date, ex)
  const created = []
  let restored = []

  await inTransaction(db, async (session) => {
    created.length = 0 // the driver may run this function again after a transient error
    const affected = asked ? await affectedAppointments(db, { employeeIds, date, ex }) : []
    // re-check inside the transaction: only rows still Pending / Confirmed are changed
    for (const a of affected) {
      const claim = await db.collection('appointments').updateOne({ _id: a._id, status: { $in: ['Pending', 'Confirmed'] }, is_archived: { $ne: true } }, {
        $set: {
          status: STATUS, reschedule_reason_code: 'clinic_closed', reschedule_requested_by: 'owner', clinic_closure_date: date,
          original_session_date: a.session_date, original_start_time: a.start_time, original_end_time: a.end_time, original_employee_id: a.employee_id || null, updated_at: now,
        },
      }, { session })
      if (!claim.matchedCount) continue
      const doc = {
        appointment_id: a._id, employee_id: a.employee_id, requested_by: user._id, reason_code: 'clinic_closed', message: reasonText,
        original_date: date, original_start: a.start_time, original_end: a.end_time, requested_at: now, expires_at: new Date(now.getTime() + EXPIRY_DAYS * DAY),
        status: 'open', new_date: null, new_start: null, new_end: null, completed_at: null, reminded: [], email_status: null,
        source: 'clinic_closure', closure_date: date, closure_text: text, reason_label: REASONS[reasonCode], previous_status: a.status,
      }
      const { insertedId } = await db.collection(REQ).insertOne(doc, { session })
      created.push({ request: { ...doc, _id: insertedId }, appt: { ...a, status: STATUS } })
    }
    for (const b of branchIds) {
      await db.collection(COLL).updateOne({ branch_id: oid(b), date }, {
        $set: { type, open_from: openFrom, open_to: openTo, reason_code: reasonCode, reason_text: reasonText, updated_at: now, last_request_id: rid, affected_count: created.length },
        $setOnInsert: { branch_id: oid(b), date, created_by: user._id, created_at: now },
      }, { upsert: true, session })
    }
    // editing hours so that a period opens again: unanswered requests for times that are open now go back
    restored = await restoreAnswered(db, { employeeIds, date, ex, session })
  })

  // ── after the commit ──
  let emailed = 0
  for (const { request, appt } of created) {
    await releaseSlotLock(db, slotKey(appt.employee_id, appt.session_date, appt.start_time), appt._id).catch(() => {})
    await markAvailability(db, appt, false)
    const status = await sendRequestMail(db, request, appt, { send }).catch((e) => { console.error('closure email failed:', e.message); return 'failed' })
    if (status === 'sent') emailed += 1
    const c = await context(db, appt)
    await notify(db, { email: c.guardianEmail, type: 'reschedule_request', title: 'Your appointment needs a new time', body: `${text} Pick a new time.`, link: '/dashboard' })
    await notify(db, { email: c.therapistEmail, type: 'clinic_closure', title: 'A session was moved to Reschedule Requested', body: `Your ${fmtClock(appt.start_time)} session on ${longDay(date)} was moved to Reschedule Requested because of the clinic hours change.`, link: '/therapist/appointments' })
  }
  await afterRestore(db, restored)
  await audit(db, { user, role: user?.role || 'Owner', action: 'calendar_exception_saved', ip, meta: { date, type, branches: branchIds, reason: reasonCode, affected: created.length, hours: type === 'half_day' ? `${openFrom}-${openTo}` : null } }).catch(() => {})
  return { date, type, affected: created.length, emailed, restored: restored.length, hours: hoursText(ex) }
}

export async function reopenDay(db, { user, ip, date, branchIds, now = new Date() }) {
  const ids = [...new Set((branchIds || []).map(String))]
  if (!ids.length || ids.some((b) => !/^[a-f0-9]{24}$/i.test(b))) throw new ClosureError(422, 'VALIDATION_ERROR', 'Keep at least one branch selected.')
  const allowed = new Set((await ownerBranches(db)).map((b) => b.id))
  if (ids.some((b) => !allowed.has(b))) throw new ClosureError(403, 'FORBIDDEN_BRANCH', 'You can only change your own branches.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || date < manilaKey(now)) throw new ClosureError(422, 'VALIDATION_ERROR', 'You cannot change a day that has already passed.')
  await ensureCollection(db)
  const employeeIds = await employeesOf(db, ids)
  let restored = []
  let removed = 0
  await inTransaction(db, async (session) => {
    restored = await restoreAnswered(db, { employeeIds, date, ex: null, session })
    removed = (await db.collection(COLL).deleteMany({ date, branch_id: { $in: ids.map(oid) } }, { session })).deletedCount || 0
  })
  const back = await afterRestore(db, restored)
  await audit(db, { user, role: user?.role || 'Owner', action: 'calendar_day_reopened', ip, meta: { date, branches: ids, removed, restored: restored.length } }).catch(() => {})
  return { date, removed, restored: restored.length, back }
}
