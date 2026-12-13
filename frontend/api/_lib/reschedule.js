// "The therapist needs to reschedule": the request, the guardian picking a new time, cancel, expiry and reminders.
//
// Data: `appointments.status` becomes 'Reschedule Requested' (every availability query only counts Pending / Confirmed, so the old
// time is free at once). The request itself lives in `reschedule_requests`. Payment fields are never touched.
// NOTE: the database validator must allow the new status: run `node api/_lib/seeders/addRescheduleStatus.js --apply` once.
import { createHash, randomBytes } from 'node:crypto'
import { ObjectId } from 'mongodb'
import { slotKey, acquireSlotLock, releaseSlotLock, markAvailability, activeSlotFilter, dateKeyOf } from './bookingCore.js'
import { insideWeeklyHours } from './weeklyHours.js'
import { AVAILABILITY_SLOTS } from '../../src/utils/availabilitySlots.js'
import { sendEmail } from './brevo.js'
import { notify, publicBase } from './sessionRecommendations.js'
import { notifyOwners } from './paymentNotifications.js'
import { clinicForEmployee } from './clinicAddress.js'
import { audit } from './noteAccess.js'
import { overlapsClosed, exceptionsForBranchRange } from './closures.js'
import { requestEmail, confirmedEmail, therapistEmail, assignedEmail, icsFor, fmtDate, fmtClock } from './rescheduleEmails.js'

export const STATUS = 'Reschedule Requested'
export const COLL = 'reschedule_requests'
export const REASONS = { emergency: 'Emergency', illness: 'Illness', schedule_conflict: 'Schedule conflict', room_unavailable: 'Room or equipment unavailable', other: 'Other', clinic_closed: 'The clinic is closed or has shorter hours' }
export const MESSAGE_MAX = 300
export const EXPIRY_DAYS = 7
export const REMIND_DAYS = [3, 1]
const CLOSED_WEEKDAYS = [0]
const LOCK_TTL_MS = 100 * 365 * 86400000
const DAY = 86400000

export class RescheduleError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; this.extra = extra }
}
export const hashToken = (t) => createHash('sha256').update(String(t || '')).digest('hex')
export const manilaKey = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const startAt = (dayKey, time) => new Date(`${dayKey}T${time || '00:00'}:00+08:00`)
const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m }
const oid = (v) => (/^[a-f0-9]{24}$/i.test(String(v || '')) ? new ObjectId(String(v)) : null)
const dayDate = (key) => new Date(`${key}T00:00:00Z`)
const nameOf = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(' ')
const serviceOf = (a) => a.session_type || a.session_mode || 'Session'

export function validateRequest({ reasonCode, message } = {}) {
  const text = String(message || '').replace(/\s+/g, ' ').trim()
  if (!Object.hasOwn(REASONS, reasonCode || '')) return { error: 'Pick a reason for rescheduling.', fields: { reason: 'Required' } }
  if (text.length > MESSAGE_MAX) return { error: `Keep the message to ${MESSAGE_MAX} characters.`, fields: { message: 'Too long' } }
  if (reasonCode === 'other' && !text) return { error: 'Write a short message when the reason is "Other".', fields: { message: 'Required' } }
  return { value: { reasonCode, message: text } }
}

// Only a confirmed session that has not started can be sent for rescheduling.
export function canRequest(appt, now = new Date()) {
  if (!appt || appt.is_archived) return false
  if (appt.status !== 'Confirmed') return false
  return startAt(dateKeyOf(appt.session_date), appt.start_time) > now
}

// The open slots of one therapist for each day. Pure, so the rules are easy to test.
//   appts: other bookings of the therapist { day, start_time, end_time, payment_state, hold_expires_at }   records: day -> availability record
export function openSlotsByDay({ days, appts, records, weekly, minutes = 60, now = new Date(), exceptions = new Map() }) {
  const out = {}
  const today = manilaKey(now)
  for (const day of days) {
    const record = records.get(day)
    if (day < today || CLOSED_WEEKDAYS.includes(dayDate(day).getUTCDay()) || record?.status === 'skipped') { out[day] = []; continue }
    const base = record?.status === 'confirmed' ? (record.slots || []).filter((s) => s.status === 'available') : AVAILABILITY_SLOTS
    const live = appts.filter((a) => a.day === day && (a.payment_state !== 'awaiting_payment' || (a.hold_expires_at && new Date(a.hold_expires_at) > now)))
    out[day] = base
      .filter((s) => toMin(s.end) - toMin(s.start) >= minutes && startAt(day, s.start) > now && insideWeeklyHours(weekly, dayDate(day), s.start, s.end) && !overlapsClosed(exceptions.get(day), s.start, s.end))
      .map((s) => ({ start: s.start, end: s.end, taken: live.some((a) => toMin(a.start_time) < toMin(s.end) && toMin(s.start) < toMin(a.end_time)) }))
  }
  return out
}

// The guardian may keep the same therapist or pick another one. The database has no "services offered" per therapist
// (booking lets anyone take any session type), so this table says which positions can take each service.
// CLINIC DECISION: adjust it to what the clinic really allows.
export const SERVICE_POSITIONS = {
  Cognitive: ['Psychologist', 'Occupational Therapist'],
  Speech: ['Speech Language Pathologist'],
  Occupational: ['Occupational Therapist'],
  Physical: ['Physical Therapist'],
  Behavioral: ['Behavior Therapist', 'Psychologist'],
  Developmental: ['Developmental Therapist', 'Occupational Therapist'],
}
export function offersService(candidate, appt, original) {
  const allowed = SERVICE_POSITIONS[appt.session_type]
  if (allowed) return allowed.includes(candidate?.position)
  return Boolean(original?.position) && candidate?.position === original.position // no service recorded: same position
}
const roleOf = (e) => e?.specialty || e?.position || 'Therapist'
const SEARCH_DAYS = 30
const dayKeys = (fromKey, n) => Array.from({ length: n }, (_, i) => new Date(dayDate(fromKey).getTime() + i * DAY).toISOString().slice(0, 10))

// Other active therapists of the same branch who offer this service (never the original one).
async function candidates(db, appt) {
  const original = appt.employee_id ? await db.collection('employees').findOne({ _id: appt.employee_id }) : null
  if (!original?.branch_id) return []
  const rows = await db.collection('employees').find({ _id: { $ne: appt.employee_id }, status: 'active', branch_id: original.branch_id }).toArray()
  const users = await db.collection('users').find({ _id: { $in: rows.map((e) => e.user_id).filter(Boolean) }, is_archived: true }, { projection: { _id: 1 } }).toArray()
  const archived = new Set(users.map((u) => String(u._id)))
  return rows.filter((e) => offersService(e, appt, original) && !archived.has(String(e.user_id)))
}

async function slotsFor(db, appt, days, now, employeeId = appt.employee_id) {
  const branchId = (await db.collection('employees').findOne({ _id: employeeId }, { projection: { branch_id: 1 } }))?.branch_id
  const [rows, records, employee, leaves, exceptions] = await Promise.all([
    db.collection('appointments').find({ employee_id: employeeId, session_date: { $gte: dayDate(days[0]), $lte: dayDate(days[days.length - 1]) }, status: { $in: ['Pending', 'Confirmed'] }, is_archived: { $ne: true }, _id: { $ne: appt._id } }, { projection: { session_date: 1, start_time: 1, end_time: 1, payment_state: 1, hold_expires_at: 1 } }).toArray(),
    db.collection('therapist_availability').find({ therapist: employeeId, date: { $gte: days[0], $lte: days[days.length - 1] }, is_archived: { $ne: true } }).toArray(),
    db.collection('employees').findOne({ _id: employeeId }, { projection: { availability: 1 } }),
    db.collection('leave_request').find({ employee: employeeId, status: 'approved', is_archived: { $ne: true } }).toArray(),
    exceptionsForBranchRange(db, branchId, days[0], days[days.length - 1]),
  ])
  const byDay = new Map(records.map((r) => [r.date, r]))
  // Approved leave closes the day, like a skipped day.
  for (const l of leaves) {
    const from = dateKeyOf(l.start_date), to = dateKeyOf(l.end_date)
    for (const day of days) if (day >= from && day <= to) byDay.set(day, { date: day, status: 'skipped' })
  }
  const minutes = Math.max(15, toMin(appt.end_time) - toMin(appt.start_time)) || 60
  return openSlotsByDay({ days, appts: rows.map((r) => ({ ...r, day: dateKeyOf(r.session_date) })), records: byDay, weekly: employee?.availability, minutes, now, exceptions })
}

// Everything the emails and screens need about one appointment. The address is the guardian email on file, never one from a request.
export async function context(db, appt) {
  const [patient, employee, clinic] = await Promise.all([
    appt.patient_id ? db.collection('patients').findOne({ _id: appt.patient_id }, { projection: { email: 1, guardian_first_name: 1, guardian_last_name: 1 } }) : null,
    appt.employee_id ? db.collection('employees').findOne({ _id: appt.employee_id }, { projection: { first_name: 1, last_name: 1, email: 1, position: 1, specialty: 1 } }) : null,
    clinicForEmployee(db, appt.employee_id).catch(() => null),
  ])
  return {
    guardianEmail: patient?.email || appt.contact_email || null,
    guardianName: [patient?.guardian_first_name, patient?.guardian_last_name].filter(Boolean).join(' ') || appt.guardian_name || '',
    patientName: appt.patient_name || 'Patient', therapistName: nameOf(employee) || appt.therapist_name || 'Your therapist', therapistEmail: employee?.email || null,
    therapistRole: roleOf(employee), service: serviceOf(appt), place: clinic?.name || 'Main Clinic',
  }
}
const originalOf = (r) => ({ date: r.original_date, start: r.original_start, end: r.original_end })
const log = (db, user, action, appt, ip, meta = {}) => audit(db, { user, role: user?.role || 'System', action, patientId: appt?.patient_id || null, ip, meta: { appointment: String(appt?._id || ''), ...meta } }).catch(() => {})

// A new token every send, so an older link stops working. Returns 'sent' | 'failed' | 'no_email'.
export async function sendRequestMail(db, request, appt, { daysLeft = 0, send = sendEmail } = {}) {
  const c = await context(db, appt)
  if (!c.guardianEmail) return 'no_email'
  const token = randomBytes(32).toString('hex')
  await db.collection(COLL).updateOne({ _id: request._id }, { $set: { token_hash: hashToken(token) } })
  const mail = requestEmail({ ...c, original: originalOf(request), reasonCode: request.reason_code, message: request.message, closureText: request.closure_text, reasonLabel: request.reason_label, daysLeft, link: `${publicBase()}/dashboard?reschedule=${request._id}&t=${token}` })
  let status = 'sent'
  try { await send({ to: c.guardianEmail, toName: c.guardianName || undefined, ...mail }) } catch (err) { console.error('reschedule email failed:', err.message); status = 'failed' }
  await db.collection(COLL).updateOne({ _id: request._id }, { $set: { email_status: status, email_sent_at: status === 'sent' ? new Date() : null } })
  return status
}

export async function latestRequest(db, appointmentId) {
  return (await db.collection(COLL).find({ appointment_id: appointmentId }).sort({ requested_at: -1 }).limit(1).toArray())[0] || null
}

// Closes every open request whose 7 days ran out and tells the therapist and the clinic. Safe to run any number of times.
export async function expireDue(db, now = new Date(), send = sendEmail) {
  const due = await db.collection(COLL).find({ status: 'open', expires_at: { $lte: now } }).toArray()
  let n = 0
  for (const r of due) {
    const claim = await db.collection(COLL).updateOne({ _id: r._id, status: 'open' }, { $set: { status: 'expired', expired_at: now }, $unset: { token_hash: '' } })
    if (!claim.modifiedCount) continue
    n += 1
    const appt = await db.collection('appointments').findOne({ _id: r.appointment_id })
    if (!appt) continue
    const c = await context(db, appt)
    await log(db, null, 'reschedule_expired', appt, null)
    await notify(db, { email: c.therapistEmail, type: 'reschedule_expired', title: 'Reschedule request expired', body: `No new time was picked for ${c.patientName}.`, link: '/therapist/appointments' })
    await notifyOwners(db, appt, { title: 'Reschedule request expired', body: `No new time was picked for ${c.patientName} (was ${fmtDate(r.original_date)}). Send a new request or cancel with a refund per clinic policy.` })
    if (c.therapistEmail) await send({ to: c.therapistEmail, ...therapistEmail({ ...c, kind: 'expired', original: originalOf(r) }) }).catch((e) => console.error('expiry email failed:', e.message))
  }
  return n
}

// Daily: remind the guardian when 3 days and 1 day are left (once each).
export async function sendReminders(db, now = new Date(), send = sendEmail) {
  const open = await db.collection(COLL).find({ status: 'open', expires_at: { $gt: now, $lte: new Date(now.getTime() + REMIND_DAYS[0] * DAY) } }).toArray()
  let sent = 0
  for (const r of open) {
    const left = Math.ceil((new Date(r.expires_at) - now) / DAY)
    const mark = left <= 1 ? 1 : 3
    if ((r.reminded || []).includes(mark)) continue
    const claim = await db.collection(COLL).updateOne({ _id: r._id, status: 'open', reminded: { $ne: mark } }, { $addToSet: { reminded: mark } })
    if (!claim.modifiedCount) continue
    const appt = await db.collection('appointments').findOne({ _id: r.appointment_id })
    if (appt && (await sendRequestMail(db, r, appt, { daysLeft: mark, send })) === 'sent') { sent += 1; await log(db, null, 'reschedule_reminder', appt, null, { daysLeft: mark }) }
  }
  return sent
}

/* ───────── therapist / owner ───────── */
export async function requestReschedule(db, { appt, user, ip, input, now = new Date(), send = sendEmail }) {
  const v = validateRequest(input)
  if (v.error) throw new RescheduleError(422, 'VALIDATION_ERROR', v.error, { fields: v.fields })
  await expireDue(db, now, send)
  const previous = await latestRequest(db, appt._id)
  const renewing = appt.status === STATUS && previous?.status === 'expired' && !appt.is_archived
  if (!renewing && !canRequest(appt, now)) {
    if (appt.status === STATUS) throw new RescheduleError(409, 'ALREADY_OPEN', 'A reschedule request is already waiting for this appointment.')
    throw new RescheduleError(409, 'ILLEGAL_TRANSITION', 'Only a confirmed session that has not started can be rescheduled.')
  }
  const original = renewing ? originalOf(previous) : { date: dateKeyOf(appt.session_date), start: appt.start_time, end: appt.end_time }
  if (!renewing) {
    const claim = await db.collection('appointments').updateOne({ _id: appt._id, status: 'Confirmed', is_archived: { $ne: true } }, { $set: { status: STATUS, updated_at: now } })
    if (!claim.matchedCount) throw new RescheduleError(409, 'ILLEGAL_TRANSITION', 'This appointment changed. Reload and try again.')
  }
  const doc = {
    appointment_id: appt._id, employee_id: appt.employee_id, requested_by: user._id, reason_code: v.value.reasonCode, message: v.value.message,
    original_date: original.date, original_start: original.start, original_end: original.end, requested_at: now, expires_at: new Date(now.getTime() + EXPIRY_DAYS * DAY),
    status: 'open', new_date: null, new_start: null, new_end: null, completed_at: null, reminded: [], email_status: null,
  }
  let request
  try {
    const { insertedId } = await db.collection(COLL).insertOne(doc) // a unique index on open requests per appointment stops a double send
    request = { ...doc, _id: insertedId }
  } catch (err) {
    if (!renewing) await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: { status: 'Confirmed' } })
    if (err.code === 11000) throw new RescheduleError(409, 'ALREADY_OPEN', 'A reschedule request is already waiting for this appointment.')
    throw err
  }
  await releaseSlotLock(db, slotKey(appt.employee_id, appt.session_date, appt.start_time), appt._id).catch(() => {})
  await markAvailability(db, appt, false)
  await log(db, user, 'reschedule_requested', appt, ip, { reason: v.value.reasonCode, from: original })
  const email = await sendRequestMail(db, request, appt, { send })
  if (email === 'sent') await log(db, user, 'reschedule_email_sent', appt, ip)
  const c = await context(db, appt)
  await notify(db, { email: c.guardianEmail, type: 'reschedule_request', title: 'Your appointment needs a new time', body: `${c.therapistName} needs to reschedule ${fmtDate(original.date)}. Pick a new time.`, link: '/dashboard' })
  return { id: String(request._id), email, guardianName: c.guardianName }
}

export async function resend(db, { appt, user, ip, send = sendEmail }) {
  const r = await latestRequest(db, appt._id)
  if (appt.status !== STATUS || r?.status !== 'open') throw new RescheduleError(409, 'NOT_OPEN', 'There is no open request to resend.')
  const email = await sendRequestMail(db, r, appt, { send })
  if (email !== 'sent') throw new RescheduleError(502, 'EMAIL_FAILED', email === 'no_email' ? 'There is no guardian email on file.' : 'The email could not be sent. Try again in a moment.')
  await log(db, user, 'reschedule_email_sent', appt, ip, { resend: true })
  return { ok: true }
}

// Take the request back: the session returns to its original time, only if that time is still free and in the future.
export async function cancelRequest(db, { appt, user, ip, now = new Date() }) {
  const r = await latestRequest(db, appt._id)
  if (appt.status !== STATUS || !r || !['open', 'expired'].includes(r.status)) throw new RescheduleError(409, 'NOT_OPEN', 'There is no open request to cancel.')
  if (startAt(r.original_date, r.original_start) <= now) throw new RescheduleError(409, 'TIME_PASSED', 'The original time has passed. Send a new request or cancel the appointment.')
  const date = dayDate(r.original_date)
  const key = slotKey(appt.employee_id, date, r.original_start)
  const clash = await db.collection('appointments').findOne(activeSlotFilter(appt.employee_id, date, r.original_start, now, appt._id), { projection: { _id: 1 } })
  if (clash || !(await acquireSlotLock(db, key, appt._id, LOCK_TTL_MS, now))) throw new RescheduleError(409, 'SLOT_TAKEN', 'Someone else booked the original time, so the request cannot be cancelled.')
  const claim = await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: { status: 'Confirmed', updated_at: now } })
  if (!claim.matchedCount) { await releaseSlotLock(db, key, appt._id).catch(() => {}); throw new RescheduleError(409, 'ILLEGAL_TRANSITION', 'This appointment changed. Reload and try again.') }
  await db.collection(COLL).updateOne({ _id: r._id }, { $set: { status: 'cancelled', cancelled_at: now }, $unset: { token_hash: '' } })
  await markAvailability(db, { ...appt, session_date: date, start_time: r.original_start }, true)
  await log(db, user, 'reschedule_cancelled', appt, ip)
  const c = await context(db, appt)
  await notify(db, { email: c.guardianEmail, type: 'reschedule_cancelled', title: 'Your appointment stays as it was', body: `${fmtDate(r.original_date)} at ${fmtClock(r.original_start)} is confirmed again.`, link: '/appointments' })
  return { ok: true }
}

// After an expired request: give the appointment up. The refund is handled by the clinic; payment fields are not changed here.
export async function cancelAppointment(db, { appt, user, ip, now = new Date() }) {
  const r = await latestRequest(db, appt._id)
  if (appt.status !== STATUS || r?.status !== 'expired') throw new RescheduleError(409, 'NOT_ALLOWED', 'This is only for a request that expired.')
  const claim = await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: { status: 'Cancelled', cancelled_reason: 'No new time was picked after a reschedule request', updated_at: now } })
  if (!claim.matchedCount) throw new RescheduleError(409, 'ILLEGAL_TRANSITION', 'This appointment changed. Reload and try again.')
  await log(db, user, 'reschedule_appointment_cancelled', appt, ip)
  await notifyOwners(db, appt, { title: 'Refund check needed', body: `${appt.patient_name || 'A patient'}'s session was cancelled after an expired reschedule request. Refund per clinic policy.` })
  const c = await context(db, appt)
  await notify(db, { email: c.guardianEmail, type: 'appointment_cancelled', title: 'Appointment cancelled', body: 'The clinic will contact you about your payment.', link: '/appointments' })
  return { ok: true }
}

/* ───────── guardian ───────── */
const ownsAppt = (a, user) => String(a.booked_by || '') === String(user._id) || Boolean(a.contact_email && user.email && a.contact_email.toLowerCase() === user.email.toLowerCase())

async function mine(db, user, requestId, now) {
  await expireDue(db, now)
  const _id = oid(requestId)
  const r = _id ? await db.collection(COLL).findOne({ _id }) : null
  const appt = r ? await db.collection('appointments').findOne({ _id: r.appointment_id }) : null
  if (!r || !appt || !ownsAppt(appt, user)) throw new RescheduleError(404, 'NOT_FOUND', 'Request not found.')
  return { r, appt }
}

export async function guardianOpen(db, user, { token = '', requestId = '', ip = null, now = new Date() } = {}) {
  await expireDue(db, now)
  const open = await db.collection(COLL).find({ status: 'open' }).sort({ requested_at: 1 }).toArray()
  if (!open.length) return { items: [] }
  const appts = await db.collection('appointments').find({ _id: { $in: open.map((r) => r.appointment_id) }, status: STATUS, is_archived: { $ne: true } }).toArray()
  const byId = new Map(appts.filter((a) => ownsAppt(a, user)).map((a) => [String(a._id), a]))
  const items = []
  for (const r of open) {
    const appt = byId.get(String(r.appointment_id))
    if (!appt) continue
    const c = await context(db, appt)
    if (!r.opened_at) { await db.collection(COLL).updateOne({ _id: r._id }, { $set: { opened_at: now } }); await log(db, user, 'reschedule_opened', appt, ip) }
    items.push({
      id: String(r._id), patientName: c.patientName, therapistId: String(appt.employee_id || ''), therapistName: c.therapistName, therapistRole: c.therapistRole, service: c.service, place: c.place,
      original: originalOf(r), reason: REASONS[r.reason_code], message: r.message || '', expiresAt: r.expires_at,
      ...(token && requestId === String(r._id) ? { linkValid: r.token_hash === hashToken(token) } : {}),
    })
  }
  return { items }
}

// Only name, role, photo and the next open date: nothing else about the other therapists leaves the server.
export async function guardianTherapists(db, user, requestId, now = new Date()) {
  const { r, appt } = await mine(db, user, requestId, now)
  if (r.status !== 'open') throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.')
  const days = dayKeys(manilaKey(now), SEARCH_DAYS)
  const items = await Promise.all((await candidates(db, appt)).map(async (e) => {
    const slots = await slotsFor(db, appt, days, now, e._id)
    const nextOpen = days.find((d) => slots[d].some((x) => !x.taken))
    return nextOpen ? { id: String(e._id), name: nameOf(e), role: roleOf(e), photo: e.profile_picture?.storage_key ? `/api/employees/${e._id}/photo` : null, nextOpen } : null
  }))
  return { items: items.filter(Boolean).sort((a, b) => a.nextOpen.localeCompare(b.nextOpen) || a.name.localeCompare(b.name)) }
}

// The therapist the guardian chose: the original one, or an eligible other (checked again here, never trusted from the browser).
async function chosenTherapist(db, appt, therapistId) {
  if (!therapistId || String(therapistId) === String(appt.employee_id)) return null
  const found = (await candidates(db, appt)).find((e) => String(e._id) === String(therapistId))
  if (!found) throw new RescheduleError(409, 'THERAPIST_UNAVAILABLE', 'That therapist is no longer available for this session. Please pick another.')
  return found
}

export async function guardianSlots(db, user, requestId, month, now = new Date(), therapistId = '') {
  const { r, appt } = await mine(db, user, requestId, now)
  if (r.status !== 'open') throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new RescheduleError(400, 'INVALID_MONTH', 'Use a month like 2026-12.')
  const other = await chosenTherapist(db, appt, therapistId)
  const [y, m] = month.split('-').map(Number)
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  return { month, days: await slotsFor(db, appt, days, now, other?._id || appt.employee_id) }
}

/* ───────── telling the new therapist ───────── */
const MAX_EMAIL_TRIES = 5
const durationOf = (a) => Math.max(15, toMin(a.end_time) - toMin(a.start_time)) || 60

// One notification per (appointment, therapist, type), however many times this runs.
async function notifyOnce(db, { email, type, title, body, link, key, data }) {
  if (!email) return
  const recipient_email = String(email).toLowerCase()
  try {
    if (await db.collection('notifications').findOne({ recipient_email, type, dedupe_key: key })) return
    await db.collection('notifications').insertOne({ recipient_email, type, title, body, link: link || null, request_id: null, dedupe_key: key, data: data || null, read: false, created_at: new Date() })
  } catch (err) { console.error('reassignment notification failed:', type, err.message) }
}

// The email to the new therapist: to their address on the employee record, retried, and its outcome stored on the
// appointment. Booking details only, nothing clinical. A failure never undoes the in-app notification.
export async function sendAssignmentEmail(db, appt, { send = sendEmail, tries = 3, waitMs = 600 } = {}) {
  const c = await context(db, appt)
  const original = appt.original_employee_id ? await db.collection('employees').findOne({ _id: appt.original_employee_id }, { projection: { first_name: 1, last_name: 1 } }) : null
  let status = c.therapistEmail ? 'failed' : 'no_email'
  let used = 0
  if (c.therapistEmail) {
    const mail = assignedEmail({
      therapistName: c.therapistName, originalName: nameOf(original) || appt.reassigned_from || 'your colleague', patientName: c.patientName, service: c.service, minutes: durationOf(appt),
      date: dateKeyOf(appt.session_date), start: appt.start_time, end: appt.end_time, place: c.place, mode: appt.session_mode === 'Online' ? 'Online' : 'Face-to-Face',
      link: `${publicBase()}/therapist/appointments?appointment=${appt._id}`,
    })
    while (used < tries && status !== 'sent') {
      used += 1
      try { await send({ to: c.therapistEmail, toName: c.therapistName, ...mail }); status = 'sent' } catch (err) {
        console.error('assignment email failed:', String(appt._id), 'try', used, err.message)
        if (used < tries) await new Promise((resolve) => setTimeout(resolve, waitMs * used))
      }
    }
  }
  await db.collection('appointments').updateOne({ _id: appt._id }, { $set: { reassign_email_status: status, reassign_email_attempts: (appt.reassign_email_attempts || 0) + used, reassign_notified_at: new Date() } })
  return status
}

// From the cron: try again the emails that did not go out, while the session is still ahead.
export async function retryAssignmentEmails(db, now = new Date(), send = sendEmail) {
  const failed = await db.collection('appointments').find({ reassign_email_status: 'failed', status: 'Confirmed', session_date: { $gte: dayDate(manilaKey(now)) } }).limit(20).toArray()
  let sent = 0
  for (const appt of failed) {
    if ((appt.reassign_email_attempts || 0) >= MAX_EMAIL_TRIES) continue
    if ((await sendAssignmentEmail(db, appt, { send, tries: 1 })) === 'sent') sent += 1
  }
  return sent
}

export async function guardianConfirm(db, user, requestId, { date, start, therapistId } = {}, { ip = null, now = new Date(), send = sendEmail, waitMs } = {}) {
  const { r, appt } = await mine(db, user, requestId, now)
  if (r.status !== 'open' || appt.status !== STATUS) throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.')
  const taken = () => new RescheduleError(409, 'SLOT_TAKEN', 'That time was just taken, please pick another.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new RescheduleError(422, 'VALIDATION_ERROR', 'Choose a date and a time.')
  const other = await chosenTherapist(db, appt, therapistId) // re-checked now: still active, same branch, offers the service
  const employeeId = other?._id || appt.employee_id
  const slot = (await slotsFor(db, appt, [date], now, employeeId))[date].find((x) => x.start === start)
  if (!slot || slot.taken) throw taken()
  const key = slotKey(employeeId, dayDate(date), slot.start)
  // The lock's _id is therapist + day + start (a unique index), so two guardians can never both get it.
  if (!(await acquireSlotLock(db, key, appt._id, LOCK_TTL_MS, now))) throw taken()
  if (await db.collection('appointments').findOne(activeSlotFilter(employeeId, dayDate(date), slot.start, now, appt._id), { projection: { _id: 1 } })) {
    await releaseSlotLock(db, key, appt._id).catch(() => {}); throw taken()
  }
  const label = AVAILABILITY_SLOTS.find((x) => x.start === slot.start)?.label || `${slot.start} - ${slot.end}`
  const before = await context(db, appt) // the original therapist, before anything changes
  const changes = {
    status: r.previous_status || 'Confirmed', session_date: dayDate(date), start_time: slot.start, end_time: slot.end, time_slot_label: label,
    rescheduled_at: now, rescheduled_by: user.email, rescheduled_from: { date: r.original_date, start: r.original_start, end: r.original_end },
    original_session_date: dayDate(r.original_date), original_start_time: r.original_start, original_end_time: r.original_end, original_employee_id: appt.employee_id || null,
    reschedule_token_hash: null, updated_at: now,
    // Payment fields are not touched: the same payment carries over, no new charge.
    ...(other ? { employee_id: other._id, therapist_name: nameOf(other), therapist_role: roleOf(other), reassigned_from: before.therapistName, reassigned_seen_at: null } : { reassigned_from: null }),
  }
  const claim = await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: changes })
  if (!claim.matchedCount) { await releaseSlotLock(db, key, appt._id).catch(() => {}); throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.') }
  const updated = { ...appt, ...changes }
  await db.collection(COLL).updateOne({ _id: r._id }, { $set: { status: 'completed', new_date: date, new_start: slot.start, new_end: slot.end, new_employee_id: employeeId, completed_at: now }, $unset: { token_hash: '' } })
  await markAvailability(db, updated, true)
  await log(db, user, 'reschedule_completed', appt, ip, { from: originalOf(r), to: { date, start: slot.start }, ...(other ? { reassigned_from: String(appt.employee_id), reassigned_to: String(other._id) } : {}) })

  // Everything below happens only after the appointment was updated.
  const c = await context(db, updated)
  const next = { date, start: slot.start, end: slot.end }
  const shortDate = fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric' })
  if (other) {
    const link = `/therapist/appointments?appointment=${appt._id}`
    const dedupe = `${appt._id}:${other._id}`
    await notifyOnce(db, { email: c.therapistEmail, type: 'appointment_assigned', key: dedupe, link, title: 'New appointment assigned to you', body: `${c.patientName} chose you for a ${c.service} session on ${shortDate} at ${fmtClock(slot.start)}. Reassigned from ${before.therapistName}.`, data: { patient: c.patientName, date: shortDate, time: fmtClock(slot.start), appointmentId: String(appt._id) } })
    await notifyOnce(db, { email: c.therapistEmail, type: 'appointment_reassigned_note', key: dedupe, link, title: 'Reassignment note', body: `${before.therapistName} could not hold this session.${appt.payment_state === 'paid' ? ' The payment is already verified.' : ''}` })
    await sendAssignmentEmail(db, updated, { send, ...(waitMs === undefined ? {} : { waitMs }) }).catch((e) => console.error('assignment email error:', String(appt._id), e.message))
    await notify(db, { email: before.therapistEmail, type: 'reschedule_reassigned', title: 'A different therapist was chosen', body: `${c.patientName.split(' ')[0]} chose a different therapist for ${fmtDate(r.original_date, { weekday: 'short', month: 'short', day: 'numeric' })}.`, link: '/therapist/appointments' })
  } else {
    await notify(db, { email: c.therapistEmail, type: 'reschedule_completed', title: 'New time picked', body: `${c.patientName} is now ${fmtDate(date)} at ${fmtClock(slot.start)}.`, link: '/therapist/appointments' })
    if (c.therapistEmail) await send({ to: c.therapistEmail, ...therapistEmail({ ...c, kind: 'completed', original: originalOf(r), next }) }).catch((e) => console.error('therapist email failed:', e.message))
  }
  if (c.guardianEmail) {
    const ics = icsFor({ id: String(appt._id), ...next, service: c.service, place: c.place, therapistName: c.therapistName })
    await send({ to: c.guardianEmail, toName: c.guardianName || undefined, ...confirmedEmail({ ...c, original: originalOf(r), next }), attachments: [{ name: 'appointment.ics', content: Buffer.from(ics).toString('base64') }] }).catch((e) => console.error('confirmation email failed:', e.message))
  }
  return { ok: true, patientName: c.patientName, therapistName: c.therapistName, originalTherapistName: before.therapistName, reassigned: Boolean(other), service: c.service, place: c.place, original: originalOf(r), next }
}

// The new therapist opened the appointment: the "New · reassigned from ..." note goes away.
export async function markReassignmentSeen(db, appt, now = new Date()) {
  if (appt.reassigned_from && !appt.reassigned_seen_at) await db.collection('appointments').updateOne({ _id: appt._id }, { $set: { reassigned_seen_at: now } })
  return { ok: true }
}
