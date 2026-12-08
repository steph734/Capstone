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
import { requestEmail, confirmedEmail, therapistEmail, icsFor, fmtDate, fmtClock } from './rescheduleEmails.js'

export const STATUS = 'Reschedule Requested'
export const COLL = 'reschedule_requests'
export const REASONS = { emergency: 'Emergency', illness: 'Illness', schedule_conflict: 'Schedule conflict', room_unavailable: 'Room or equipment unavailable', other: 'Other' }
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
export function openSlotsByDay({ days, appts, records, weekly, minutes = 60, now = new Date() }) {
  const out = {}
  const today = manilaKey(now)
  for (const day of days) {
    const record = records.get(day)
    if (day < today || CLOSED_WEEKDAYS.includes(dayDate(day).getUTCDay()) || record?.status === 'skipped') { out[day] = []; continue }
    const base = record?.status === 'confirmed' ? (record.slots || []).filter((s) => s.status === 'available') : AVAILABILITY_SLOTS
    const live = appts.filter((a) => a.day === day && (a.payment_state !== 'awaiting_payment' || (a.hold_expires_at && new Date(a.hold_expires_at) > now)))
    out[day] = base
      .filter((s) => toMin(s.end) - toMin(s.start) >= minutes && startAt(day, s.start) > now && insideWeeklyHours(weekly, dayDate(day), s.start, s.end))
      .map((s) => ({ start: s.start, end: s.end, taken: live.some((a) => toMin(a.start_time) < toMin(s.end) && toMin(s.start) < toMin(a.end_time)) }))
  }
  return out
}

async function slotsFor(db, appt, days, now) {
  const [rows, records, employee] = await Promise.all([
    db.collection('appointments').find({ employee_id: appt.employee_id, session_date: { $gte: dayDate(days[0]), $lte: dayDate(days[days.length - 1]) }, status: { $in: ['Pending', 'Confirmed'] }, is_archived: { $ne: true }, _id: { $ne: appt._id } }, { projection: { session_date: 1, start_time: 1, end_time: 1, payment_state: 1, hold_expires_at: 1 } }).toArray(),
    db.collection('therapist_availability').find({ therapist: appt.employee_id, date: { $gte: days[0], $lte: days[days.length - 1] }, is_archived: { $ne: true } }).toArray(),
    db.collection('employees').findOne({ _id: appt.employee_id }, { projection: { availability: 1 } }),
  ])
  const minutes = Math.max(15, toMin(appt.end_time) - toMin(appt.start_time)) || 60
  return openSlotsByDay({ days, appts: rows.map((r) => ({ ...r, day: dateKeyOf(r.session_date) })), records: new Map(records.map((r) => [r.date, r])), weekly: employee?.availability, minutes, now })
}

// Everything the emails and screens need about one appointment. The address is the guardian email on file, never one from a request.
async function context(db, appt) {
  const [patient, employee, clinic] = await Promise.all([
    appt.patient_id ? db.collection('patients').findOne({ _id: appt.patient_id }, { projection: { email: 1, guardian_first_name: 1, guardian_last_name: 1 } }) : null,
    appt.employee_id ? db.collection('employees').findOne({ _id: appt.employee_id }, { projection: { first_name: 1, last_name: 1, email: 1 } }) : null,
    clinicForEmployee(db, appt.employee_id).catch(() => null),
  ])
  return {
    guardianEmail: patient?.email || appt.contact_email || null,
    guardianName: [patient?.guardian_first_name, patient?.guardian_last_name].filter(Boolean).join(' ') || appt.guardian_name || '',
    patientName: appt.patient_name || 'Patient', therapistName: nameOf(employee) || appt.therapist_name || 'Your therapist', therapistEmail: employee?.email || null,
    service: serviceOf(appt), place: clinic?.name || 'Main Clinic',
  }
}
const originalOf = (r) => ({ date: r.original_date, start: r.original_start, end: r.original_end })
const log = (db, user, action, appt, ip, meta = {}) => audit(db, { user, role: user?.role || 'System', action, patientId: appt?.patient_id || null, ip, meta: { appointment: String(appt?._id || ''), ...meta } }).catch(() => {})

// A new token every send, so an older link stops working. Returns 'sent' | 'failed' | 'no_email'.
async function sendRequestMail(db, request, appt, { daysLeft = 0, send = sendEmail } = {}) {
  const c = await context(db, appt)
  if (!c.guardianEmail) return 'no_email'
  const token = randomBytes(32).toString('hex')
  await db.collection(COLL).updateOne({ _id: request._id }, { $set: { token_hash: hashToken(token) } })
  const mail = requestEmail({ ...c, original: originalOf(request), reasonCode: request.reason_code, message: request.message, daysLeft, link: `${publicBase()}/dashboard?reschedule=${request._id}&t=${token}` })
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
      id: String(r._id), patientName: c.patientName, therapistName: c.therapistName, service: c.service, place: c.place,
      original: originalOf(r), reason: REASONS[r.reason_code], message: r.message || '', expiresAt: r.expires_at,
      ...(token && requestId === String(r._id) ? { linkValid: r.token_hash === hashToken(token) } : {}),
    })
  }
  return { items }
}

export async function guardianSlots(db, user, requestId, month, now = new Date()) {
  const { r, appt } = await mine(db, user, requestId, now)
  if (r.status !== 'open') throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new RescheduleError(400, 'INVALID_MONTH', 'Use a month like 2026-12.')
  const [y, m] = month.split('-').map(Number)
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  return { month, days: await slotsFor(db, appt, days, now) }
}

export async function guardianConfirm(db, user, requestId, { date, start } = {}, { ip = null, now = new Date(), send = sendEmail } = {}) {
  const { r, appt } = await mine(db, user, requestId, now)
  if (r.status !== 'open' || appt.status !== STATUS) throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.')
  const taken = () => new RescheduleError(409, 'SLOT_TAKEN', 'That time was just taken, please pick another.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new RescheduleError(422, 'VALIDATION_ERROR', 'Choose a date and a time.')
  const slot = (await slotsFor(db, appt, [date], now))[date].find((s) => s.start === start)
  if (!slot || slot.taken) throw taken()
  const key = slotKey(appt.employee_id, dayDate(date), slot.start)
  if (!(await acquireSlotLock(db, key, appt._id, LOCK_TTL_MS, now))) throw taken() // the lock's _id is therapist + day + start
  const label = AVAILABILITY_SLOTS.find((s) => s.start === slot.start)?.label || `${slot.start} - ${slot.end}`
  const claim = await db.collection('appointments').updateOne({ _id: appt._id, status: STATUS }, { $set: {
    status: 'Confirmed', session_date: dayDate(date), start_time: slot.start, end_time: slot.end, time_slot_label: label,
    rescheduled_at: now, rescheduled_by: user.email, rescheduled_from: { date: r.original_date, start: r.original_start, end: r.original_end }, updated_at: now,
  } })
  if (!claim.matchedCount) { await releaseSlotLock(db, key, appt._id).catch(() => {}); throw new RescheduleError(409, 'CLOSED', 'This request is no longer open.') }
  await db.collection(COLL).updateOne({ _id: r._id }, { $set: { status: 'completed', new_date: date, new_start: slot.start, new_end: slot.end, completed_at: now }, $unset: { token_hash: '' } })
  await markAvailability(db, { ...appt, session_date: dayDate(date), start_time: slot.start }, true)
  await log(db, user, 'reschedule_completed', appt, ip, { from: originalOf(r), to: { date, start: slot.start } })

  const c = await context(db, appt)
  const next = { date, start: slot.start, end: slot.end }
  await notify(db, { email: c.therapistEmail, type: 'reschedule_completed', title: 'New time picked', body: `${c.patientName} is now ${fmtDate(date)} at ${fmtClock(slot.start)}.`, link: '/therapist/appointments' })
  if (c.therapistEmail) await send({ to: c.therapistEmail, ...therapistEmail({ ...c, kind: 'completed', original: originalOf(r), next }) }).catch((e) => console.error('therapist email failed:', e.message))
  if (c.guardianEmail) {
    const ics = icsFor({ id: String(appt._id), ...next, service: c.service, place: c.place, therapistName: c.therapistName })
    await send({ to: c.guardianEmail, toName: c.guardianName || undefined, ...confirmedEmail({ ...c, original: originalOf(r), next }), attachments: [{ name: 'appointment.ics', content: Buffer.from(ics).toString('base64') }] }).catch((e) => console.error('confirmation email failed:', e.message))
  }
  return { ok: true, patientName: c.patientName, therapistName: c.therapistName, service: c.service, place: c.place, original: originalOf(r), next }
}
