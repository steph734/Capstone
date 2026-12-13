import mongoose from 'mongoose'
import { getDb } from '../mongo.js'
import { branchOfEmployee, exceptionsBetween, exceptionsForBranchRange, summaryOf } from '../closures.js'

// GET /api/appointments/availability?year=2026&month=10[&employeeId=...]
// Reads the `appointments` collection (and the therapist's own slot list) for the month and answers, keyed the way the calendar keys
// its cells ("YYYY-M-D", M is 0-based):
//   booked  days that already have a LIVE booking (for the chosen therapist when employeeId is given, otherwise anyone's)
//   full    days where that therapist opened slots and none are left (only with employeeId)
// "Live" means a booking that really holds the slot: pending / confirmed / completed, not archived, and not a payment that failed,
// expired or was cancelled. An unpaid hold only counts until its hold runs out.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const year = Number(req.query.year)
  const month = Number(req.query.month) // 0-based, as the calendar keys it
  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    return res.status(400).json({ error: 'year and month query params are required.' })
  }
  const employeeRaw = String(req.query.employeeId || '').trim()
  if (employeeRaw && !mongoose.isValidObjectId(employeeRaw)) return res.status(400).json({ error: 'Invalid employeeId.' })
  const employeeId = employeeRaw ? new mongoose.Types.ObjectId(employeeRaw) : null

  try {
    const db = await getDb()
    const now = new Date()
    const start = new Date(Date.UTC(year, month, 1))
    const end = new Date(Date.UTC(year, month + 1, 1))

    // session_date is stored as Date.UTC(year, month, day) by the booking routes, so the UTC getters give the same calendar day back.
    const appointments = await db.collection('appointments')
      .find(
        {
          session_date: { $gte: start, $lt: end },
          status: { $in: ['Pending', 'Confirmed', 'Completed'] },
          is_archived: { $ne: true },
          ...(employeeId ? { employee_id: employeeId } : {}),
          $or: [
            { payment_state: { $nin: ['awaiting_payment', 'pending_verification', 'expired', 'failed', 'cancelled'] } }, // paid, cash, or older rows with no state
            { payment_state: { $in: ['awaiting_payment', 'pending_verification'] }, hold_expires_at: { $gt: now } }, // a hold that is still running
          ],
        },
        { projection: { session_date: 1 } },
      )
      .toArray()
    const keyOf = (d) => `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`
    const booked = [...new Set(appointments.map((a) => keyOf(a.session_date)))]

    let full = []
    if (employeeId) {
      const pad = (n) => String(n).padStart(2, '0')
      const from = `${year}-${pad(month + 1)}-01`
      const to = `${month === 11 ? year + 1 : year}-${pad(((month + 1) % 12) + 1)}-01`
      const days = await db.collection('therapist_availability')
        .find({ therapist: employeeId, date: { $gte: from, $lt: to }, is_archived: { $ne: true } }, { projection: { date: 1, slots: 1 } })
        .toArray()
      full = days
        .filter((d) => Array.isArray(d.slots) && d.slots.length > 0 && d.slots.every((s) => s.status !== 'available'))
        .map((d) => { const [y, m, dd] = String(d.date).split('-').map(Number); return `${y}-${m - 1}-${dd}` })
    }

    // The clinic's closed and half days for this therapist's branch ("Y-M-D" like the other lists).
    const closures = {}
    let branchName = ''
    if (employeeId) {
      const branch = await branchOfEmployee(db, employeeId)
      if (branch) { const b = await db.collection('branchs').findOne({ _id: (branch instanceof mongoose.Types.ObjectId ? branch : new mongoose.Types.ObjectId(String(branch))) }, { projection: { branch_name: 1 } }).catch(() => null); branchName = b?.branch_name || '' }
      const pad = (n) => String(n).padStart(2, '0')
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
      const map = await exceptionsForBranchRange(db, branch, `${year}-${pad(month + 1)}-01`, `${year}-${pad(month + 1)}-${pad(last)}`)
      for (const [date, ex] of map) { const [y, m, d] = date.split('-').map(Number); closures[`${y}-${m - 1}-${d}`] = summaryOf(ex) }
    }

    // No therapist chosen yet: show every branch's closed / half day (marked partial when not all branches have it).
    // Picking a therapist then shows that therapist's own branch.
    if (!employeeId) {
      const pad = (n) => String(n).padStart(2, '0')
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
      const branchRows = await db.collection('branchs').find({ status: { $ne: 'Archived' }, is_archived: { $ne: true } }, { projection: { branch_name: 1 } }).toArray()
      const branchNames = new Map(branchRows.map((b) => [String(b._id), b.branch_name]))
      const rows = await exceptionsBetween(db, { from: `${year}-${pad(month + 1)}-01`, to: `${year}-${pad(month + 1)}-${pad(last)}` })
      const byDay = new Map()
      for (const r of rows) byDay.set(r.date, [...(byDay.get(r.date) || []), r])
      for (const [date, list] of byDay) {
        const pick = list.find((r) => r.type === 'closed') || list[0]
        const hit = list.filter((r) => r.type === pick.type)
        const [y, m, d] = date.split('-').map(Number)
        closures[`${y}-${m - 1}-${d}`] = { ...summaryOf(pick), partial: new Set(hit.map((r) => String(r.branch_id))).size < branchNames.size, branches: hit.map((r) => branchNames.get(String(r.branch_id))).filter(Boolean) }
      }
    }

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ booked, full, closures, branchName })
  } catch (err) {
    console.error('appointments/availability error:', err)
    return res.status(500).json({ error: err.message || 'Could not load availability.' })
  }
}
