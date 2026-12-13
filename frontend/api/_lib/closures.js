// Session calendar exceptions: the owner marks a date as a "half day" (only some hours open) or "closed".
//
// Collection `availability_exceptions` { branch_id, date 'YYYY-MM-DD' (Asia/Manila), type 'closed' | 'half_day', open_from, open_to ('HH:mm' or null),
// reason_code, reason_text, created_by, created_at, updated_at } with a unique index on { branch_id, date }.
// A normal open day has NO document. These rules are pure (no database) so the server and the tests share them; the
// database helpers are at the bottom. Weekly hours and the clinic hours stay where they are: an exception overrides them for one date.
import { ObjectId } from 'mongodb'
import { AVAILABILITY_SLOTS } from '../../src/utils/availabilitySlots.js'

export const COLL = 'availability_exceptions'
export const TYPES = ['closed', 'half_day']
export const REASONS = { holiday: 'Holiday', emergency: 'Emergency', weather: 'Weather', staff_training: 'Staff training', other: 'Other' }
export const REASON_TEXT_MAX = 120
export const WEEKLY_OFF = [0] // Sunday: the clinic never runs, so it cannot be edited
export const CLINIC_OPEN = AVAILABILITY_SLOTS[0].start // 08:00
export const CLINIC_CLOSE = AVAILABILITY_SLOTS[AVAILABILITY_SLOTS.length - 1].end // 17:00
export const MORNING = { from: CLINIC_OPEN, to: '12:00' }
export const AFTERNOON = { from: '13:00', to: CLINIC_CLOSE }

const HM = /^([01]\d|2[0-3]):[0-5]\d$/
export const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m }
export const fmtClock = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
export const manilaKey = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
export const dayDate = (key) => new Date(`${key}T00:00:00Z`)
export const isWeeklyOff = (key) => WEEKLY_OFF.includes(dayDate(key).getUTCDay())
export const longDay = (key) => dayDate(key).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })

export class ClosureError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; this.extra = extra }
}

// The open window of an exception: null = nothing is open.
export const openWindow = (ex) => (!ex ? { from: CLINIC_OPEN, to: CLINIC_CLOSE } : ex.type === 'closed' ? null : { from: ex.open_from, to: ex.open_to })

// Does the time range [start, end) fall (even partly) in a closed period of that day? No exception = never.
export function overlapsClosed(ex, start, end) {
  if (!ex) return false
  const win = openWindow(ex)
  if (!win) return true
  const s = toMin(start), e = toMin(end || start)
  return !(s >= toMin(win.from) && e <= toMin(win.to))
}

// The closed periods of a day inside clinic hours, for the text and the bar: [{ from, to }]
export function closedPeriods(ex) {
  if (!ex) return []
  const win = openWindow(ex)
  if (!win) return [{ from: CLINIC_OPEN, to: CLINIC_CLOSE }]
  const out = []
  if (toMin(win.from) > toMin(CLINIC_OPEN)) out.push({ from: CLINIC_OPEN, to: win.from })
  if (toMin(win.to) < toMin(CLINIC_CLOSE)) out.push({ from: win.to, to: CLINIC_CLOSE })
  return out
}

// "Open 8:00 AM to 12:00 PM. Closed 1:00 PM to 5:00 PM." / "Closed all day."
export function hoursText(ex) {
  if (!ex) return `Open ${fmtClock(CLINIC_OPEN)} to ${fmtClock(CLINIC_CLOSE)}.`
  const win = openWindow(ex)
  if (!win) return 'Closed all day.'
  const closed = closedPeriods(ex).map((p) => `${fmtClock(p.from)} to ${fmtClock(p.to)}`).join(' and ')
  return `Open ${fmtClock(win.from)} to ${fmtClock(win.to)}.${closed ? ` Closed ${closed}.` : ''}`
}

// Hourly slots that are still open on that day (used to trim slot lists).
export const slotOpen = (ex, slot) => !overlapsClosed(ex, slot.start, slot.end)

// Validates the owner's request. -> { value } or { error, fields }
export function validateException(input = {}, { today = manilaKey() } = {}) {
  const fail = (error, field) => ({ error, fields: { [field]: error } })
  const date = String(input.date || '')
  if (!isDay(date)) return fail('Pick a valid date.', 'date')
  if (date < today) return fail('You cannot change a day that has already passed.', 'date')
  if (isWeeklyOff(date)) return fail('The clinic is already closed on Sundays.', 'date')
  const type = String(input.type || '')
  if (!TYPES.includes(type)) return fail('Choose half day or closed.', 'type')
  let openFrom = null, openTo = null
  if (type === 'half_day') {
    openFrom = String(input.openFrom || ''); openTo = String(input.openTo || '')
    if (!HM.test(openFrom) || !HM.test(openTo)) return fail('Pick the opening and closing time.', 'hours')
    if (toMin(openFrom) % 30 || toMin(openTo) % 30) return fail('Times go in 30 minute steps.', 'hours')
    if (toMin(openFrom) < toMin(CLINIC_OPEN) || toMin(openTo) > toMin(CLINIC_CLOSE)) return fail(`Hours must be inside the clinic day, ${fmtClock(CLINIC_OPEN)} to ${fmtClock(CLINIC_CLOSE)}.`, 'hours')
    if (toMin(openTo) - toMin(openFrom) < 60) return fail('Keep the clinic open for at least 1 hour, or close the whole day.', 'hours')
  }
  const reasonCode = String(input.reasonCode || '')
  if (!Object.hasOwn(REASONS, reasonCode)) return fail('Pick a reason.', 'reason')
  const reasonText = String(input.reasonText || '').replace(/\s+/g, ' ').trim()
  if (reasonText.length > REASON_TEXT_MAX) return fail(`Keep the note to ${REASON_TEXT_MAX} characters.`, 'reasonText')
  const branchIds = [...new Set((Array.isArray(input.branchIds) ? input.branchIds : []).map(String))]
  if (!branchIds.length || branchIds.some((b) => !/^[a-f0-9]{24}$/i.test(b))) return fail('Keep at least one branch selected.', 'branches')
  return { value: { date, type, openFrom, openTo, reasonCode, reasonText, branchIds, notify: input.notify !== false } }
}

/* ───────── database helpers ───────── */
const toId = (v) => (v instanceof ObjectId ? v : new ObjectId(String(v)))
let ready = null
// Creates the collection (with a validator) and the unique index once per process. Safe to call every time.
export function ensureCollection(db) {
  if (!ready) {
    ready = (async () => {
      const have = (await db.listCollections({ name: COLL }).toArray()).length > 0
      if (!have) {
        await db.createCollection(COLL, {
          validator: { $jsonSchema: { bsonType: 'object', required: ['branch_id', 'date', 'type'], properties: {
            branch_id: { bsonType: 'objectId' }, date: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            type: { enum: TYPES }, open_from: { bsonType: ['string', 'null'] }, open_to: { bsonType: ['string', 'null'] },
            reason_code: { enum: Object.keys(REASONS) }, reason_text: { bsonType: ['string', 'null'], maxLength: REASON_TEXT_MAX },
          } } },
        }).catch((e) => { if (e.code !== 48) throw e })
      }
      await db.collection(COLL).createIndex({ branch_id: 1, date: 1 }, { unique: true, name: 'one_exception_per_branch_day' })
    })().catch((e) => { ready = null; throw e })
  }
  return ready
}

// Exceptions in a date range, optionally for some branches only.
export async function exceptionsBetween(db, { from, to, branchIds = null }) {
  const q = { date: { $gte: from, $lte: to } }
  if (branchIds) q.branch_id = { $in: branchIds.map(toId) }
  return db.collection(COLL).find(q).toArray().catch((e) => { if (e.code === 26) return []; throw e }) // 26 = collection does not exist yet
}

export async function branchOfEmployee(db, employeeId) {
  if (!employeeId) return null
  const e = await db.collection('employees').findOne({ _id: toId(employeeId) }, { projection: { branch_id: 1 } })
  return e?.branch_id || null
}

// The exception a therapist's booking day falls under (their branch), or null.
export async function exceptionFor(db, employeeId, dateKey) {
  const branch = await branchOfEmployee(db, employeeId)
  if (!branch) return null
  return db.collection(COLL).findOne({ branch_id: branch, date: dateKey }).catch((e) => { if (e.code === 26) return null; throw e })
}

// Booking guard: is this time closed by the clinic? -> the exception or null.
export async function closedAt(db, employeeId, sessionDate, start, end) {
  if (!employeeId || !start) return null
  const key = new Date(sessionDate).toISOString().slice(0, 10)
  const ex = await exceptionFor(db, employeeId, key)
  return overlapsClosed(ex, start, end || `${String(Math.floor((toMin(start) + 60) / 60)).padStart(2, '0')}:${String((toMin(start) + 60) % 60).padStart(2, '0')}`) ? ex : null
}
export const CLINIC_CLOSED = { error: 'The clinic is closed at this time. Please pick another time.', code: 'CLINIC_CLOSED' }

// Map day -> exception for one branch (used by slot lists).
export async function exceptionsForBranchRange(db, branchId, from, to) {
  if (!branchId) return new Map()
  const rows = await exceptionsBetween(db, { from, to, branchIds: [branchId] })
  return new Map(rows.map((r) => [r.date, r]))
}

// Appointments that fall in the closed periods. `employeeIds` = therapists of the branches. Pending and Confirmed bookings count.
export async function affectedAppointments(db, { employeeIds, date, ex }) {
  if (!employeeIds.length) return []
  const rows = await db.collection('appointments').find({
    employee_id: { $in: employeeIds }, session_date: dayDate(date), status: { $in: ['Pending', 'Confirmed'] }, is_archived: { $ne: true },
    payment_state: { $nin: ['awaiting_payment', 'pending_verification', 'expired', 'failed', 'cancelled'] },
  }).toArray()
  return rows.filter((a) => overlapsClosed(ex, a.start_time, a.end_time)).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
}

export const summaryOf = (ex) => (ex ? { type: ex.type, openFrom: ex.open_from || null, openTo: ex.open_to || null, reasonCode: ex.reason_code || null, reasonText: ex.reason_text || '', hours: hoursText(ex) } : null)
