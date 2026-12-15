import mongoose from 'mongoose'
import { getDb } from '../mongo.js'
import { hasWeeklyHours, insideWeeklyHours, dayOfDate } from '../weeklyHours.js'
import { AVAILABILITY_SLOTS } from '../../../src/utils/availabilitySlots.js'
import { exceptionFor, overlapsClosed, summaryOf } from '../closures.js'

// GET /api/appointments/therapist-slots?employeeId=...&date=YYYY-MM-DD -> the
// same-day time slots that therapist confirmed after clocking in (see
// backend/routes/attendance.js POST/GET /api/attendance/availability, which
// writes to this same `therapist_availability` collection from the Express
// API). `slots: null` means they haven't answered for that day yet — the
// booking page falls back to the default slot list in that case, since for
// any date besides today the therapist won't have clocked in yet to answer.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const employeeId = String(req.query.employeeId || '').trim()
  const date = String(req.query.date || '').trim()
  if (!employeeId || !date) {
    return res.status(400).json({ error: 'employeeId and date query params are required.' })
  }
  if (!mongoose.isValidObjectId(employeeId)) {
    return res.status(400).json({ error: 'Invalid employeeId.' })
  }

  try {
    const db = await getDb()
    const record = await db.collection('therapist_availability').findOne({
      therapist: new mongoose.Types.ObjectId(employeeId),
      date,
      is_archived: { $ne: true },
    })
    // `slots` is an array of { start, end, status, appointment } — the
    // booking page treats an entry as open only while status is 'available'.
    // The therapist's weekly hours narrow whatever is offered.
    const hours = (await db.collection('employees').findOne({ _id: new mongoose.Types.ObjectId(employeeId) }, { projection: { availability: 1 } }))?.availability
    // Same rule as the therapist's own schedule: their confirmed list when they made one, a skipped day offers nothing,
    // and otherwise the standard clinic grid (Sunday closed). Without this, every future day showed "Not Available".
    const day = new Date(`${date}T00:00:00Z`)
    const answered = record && (record.status === 'confirmed' || (!record.status && Array.isArray(record.slots)))
    let slots
    if (record?.status === 'skipped' || (!answered && day.getUTCDay() === 0)) slots = []
    else if (answered) slots = record.slots
    else slots = AVAILABILITY_SLOTS.map((s) => ({ start: s.start, end: s.end, status: 'available' }))
    if (hasWeeklyHours(hours)) {
      const inside = (s) => s.status === 'booked' || insideWeeklyHours(hours, day, s.start, s.end)
      if (hours.find((d) => d.day === dayOfDate(day))?.off !== false) slots = []
      else slots = slots.filter(inside)
    }
    // Times that have already started (clinic time) can no longer be booked: a past day offers nothing, today only what is still ahead.
    const manila = new Date(Date.now() + 8 * 3600000).toISOString()
    if (date < manila.slice(0, 10)) slots = []
    else if (date === manila.slice(0, 10) && slots) slots = slots.filter((s) => s.start > manila.slice(11, 16))
    // A clinic closure or half day for this branch and date: no slot in the closed hours (even when the therapist has not answered yet).
    const closure = await exceptionFor(db, employeeId, date)
    if (closure) {
      const open = (s) => !overlapsClosed(closure, s.start, s.end)
      if (slots) slots = slots.filter(open)
      else if (closure.type === 'closed') slots = [] // a closed day offers nothing, even before the therapist answers
    }
    return res.status(200).json({ date, slots, closure: summaryOf(closure), dayOff: record?.status === 'skipped' })
  } catch (err) {
    console.error('appointments/therapist-slots error:', err)
    return res.status(500).json({ error: err.message || 'Could not load availability.' })
  }
}
