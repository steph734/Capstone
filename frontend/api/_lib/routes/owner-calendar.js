// Owner Appointments: the Session calendar (open / half day / closed).
//   GET  /api/owner/calendar?month=2026-12            dots for the month (+ the branches)
//   GET  /api/owner/calendar/day?date=2026-12-24      one day: appointments, per-branch hours, what can be edited
//   POST /api/owner/calendar/exceptions               { date, type, openFrom, openTo, branchIds, reasonCode, reasonText, notify, preview?, requestId? }
//   POST /api/owner/calendar/exceptions/reopen        { date, branchIds }
// Only the Owner writes (Super Admin and Manager can look). Branch scope comes from the branch switcher header, like the other owner pages.
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { BRANCH_STAFF, branchScope } from '../branchScope.js'
import { realBookingsOnly } from '../bookingCore.js'
import { stageOf } from '../bookingFlowRules.js'
import { tooManyRequests } from '../rateLimit.js'
import { AVAILABILITY_SLOTS } from '../../../src/utils/availabilitySlots.js'
import {
  COLL, ClosureError, exceptionsBetween, ensureCollection, summaryOf, isWeeklyOff, isDay, dayDate, manilaKey, hoursText, overlapsClosed, openWindow, fmtClock,
} from '../closures.js'
import { ownerBranches, employeesOf, previewClosure, saveClosure, reopenDay } from '../closuresApply.js'

const label = (a) => (a.status === 'Reschedule Requested' ? 'Reschedule requested' : a.status)
const keyOf = (d) => new Date(d).toISOString().slice(0, 10)

// Dot for one day when several branches are looked at: Closed / Half day only when EVERY branch says the same.
export function dayState({ weeklyOff, exceptions, branchCount, booked }) {
  if (weeklyOff) return 'closed'
  if (exceptions.length && exceptions.length === branchCount) {
    if (exceptions.every((e) => e.type === 'closed')) return 'closed'
    if (exceptions.every((e) => e.type === 'half_day')) return 'half'
  }
  return booked ? 'booked' : 'available'
}

export default async function handler(req, res) {
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: BRANCH_STAFF })
    if (!ctx) return
    const { db, user } = ctx
    const path = String(req.path || req.url || '').split('?')[0].replace(/\/+$/, '')
    const scope = branchScope(user, req)
    const branches = await ownerBranches(db)
    const scoped = scope ? branches.filter((b) => b.id === String(scope)) : branches
    const scopedIds = scoped.map((b) => b.id)
    res.setHeader('Cache-Control', 'no-store')

    if (req.method === 'GET' && path.endsWith('/calendar')) {
      const month = String(req.query?.month || '')
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'Use a month like 2026-12.' })
      const [y, m] = month.split('-').map(Number)
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const from = `${month}-01`, to = `${month}-${String(last).padStart(2, '0')}`
      const employeeIds = await employeesOf(db, scopedIds)
      const [rows, exs] = await Promise.all([
        employeeIds.length ? db.collection('appointments').aggregate([
          { $match: { employee_id: { $in: employeeIds }, is_archived: { $ne: true }, status: { $in: ['Pending', 'Confirmed', 'Completed'] }, ...realBookingsOnly, session_date: { $gte: dayDate(from), $lte: dayDate(to) } } },
          { $group: { _id: '$session_date', count: { $sum: 1 } } },
        ]).toArray() : [],
        exceptionsBetween(db, { from, to, branchIds: scopedIds }),
      ])
      const count = new Map(rows.map((r) => [keyOf(r._id), r.count]))
      const byDay = new Map()
      for (const e of exs) byDay.set(e.date, [...(byDay.get(e.date) || []), e])
      const days = {}
      for (let d = 1; d <= last; d += 1) {
        const key = `${month}-${String(d).padStart(2, '0')}`
        days[key] = { state: dayState({ weeklyOff: isWeeklyOff(key), exceptions: byDay.get(key) || [], branchCount: scopedIds.length, booked: (count.get(key) || 0) > 0 }), count: count.get(key) || 0 }
      }
      return res.status(200).json({ month, today: manilaKey(), days, branches, canEdit: user.role === 'Owner' })
    }

    if (req.method === 'GET' && path.endsWith('/calendar/day')) {
      const date = String(req.query?.date || '')
      if (!isDay(date)) return res.status(400).json({ error: 'Use a date like 2026-12-24.' })
      const employeeIds = await employeesOf(db, scopedIds)
      const [appts, exs, emps] = await Promise.all([
        employeeIds.length ? db.collection('appointments').find({ employee_id: { $in: employeeIds }, session_date: dayDate(date), is_archived: { $ne: true }, status: { $in: ['Pending', 'Confirmed', 'Reschedule Requested', 'Completed'] }, ...realBookingsOnly }).sort({ start_time: 1 }).toArray() : [],
        exceptionsBetween(db, { from: date, to: date, branchIds: scopedIds }),
        db.collection('employees').find({ _id: { $in: employeeIds } }, { projection: { branch_id: 1 } }).toArray(),
      ])
      const branchOfEmp = new Map(emps.map((e) => [String(e._id), String(e.branch_id)]))
      const nameOf = new Map(branches.map((b) => [b.id, b.name]))
      const exByBranch = new Map(exs.map((e) => [String(e.branch_id), e]))
      const perBranch = scoped.map((b) => ({ branchId: b.id, name: b.name, ...(summaryOf(exByBranch.get(b.id)) || { type: 'open', hours: hoursText(null) }) }))
      const types = new Set(perBranch.map((p) => p.type))
      const same = types.size === 1
      const status = isWeeklyOff(date) ? 'closed' : same ? (perBranch[0]?.type === 'closed' ? 'closed' : perBranch[0]?.type === 'half_day' ? 'half' : 'open') : 'mixed'
      const win = same ? openWindow(exByBranch.get(perBranch[0]?.branchId)) : { from: AVAILABILITY_SLOTS[0].start, to: AVAILABILITY_SLOTS[AVAILABILITY_SLOTS.length - 1].end }
      const exOne = same ? exByBranch.get(perBranch[0]?.branchId) : null
      const live = appts.filter((a) => a.status !== 'Reschedule Requested')
      const taken = new Set(live.map((a) => a.start_time))
      const slotsOpen = status === 'closed' ? 0 : AVAILABILITY_SLOTS.filter((s) => !overlapsClosed(exOne, s.start, s.end) && !taken.has(s.start)).length
      const past = date < manilaKey()
      const weeklyOff = isWeeklyOff(date)
      return res.status(200).json({
        date, status, weeklyOff, past, editable: user.role === 'Owner' && !past && !weeklyOff,
        hours: win ? `${fmtClock(win.from)} to ${fmtClock(win.to)}` : null, hoursText: exOne !== null || same ? hoursText(exOne) : null,
        exception: same ? summaryOf(exOne) : null, perBranch, slotsOpen,
        appointments: appts.map((a) => ({
          id: String(a._id), start: a.start_time, end: a.end_time, time: fmtClock(a.start_time), patient: a.patient_name || 'Patient', therapist: a.therapist_name || '', service: a.session_type || a.therapist_role || 'Session',
          status: a.status, statusLabel: label(a), stage: stageOf({ ...a, status: a.status || 'Pending' }), branch: nameOf.get(branchOfEmp.get(String(a.employee_id))) || '',
        })),
        branches,
      })
    }

    if (req.method === 'POST' && path.endsWith('/exceptions')) {
      if (user.role !== 'Owner') return res.status(403).json({ error: 'Only the clinic owner can change the calendar.' })
      if (await tooManyRequests(res, `calendar-exception:${user._id}`, { max: 30, windowMs: 10 * 60 * 1000, userId: user._id })) return
      await ensureCollection(db)
      const body = req.body || {}
      if (body.preview) return res.status(200).json(await previewClosure(db, body, { user }))
      return res.status(200).json(await saveClosure(db, { user, ip: ctx.ip, input: body, requestId: body.requestId }))
    }

    if (req.method === 'POST' && path.endsWith('/exceptions/reopen')) {
      if (user.role !== 'Owner') return res.status(403).json({ error: 'Only the clinic owner can change the calendar.' })
      if (await tooManyRequests(res, `calendar-exception:${user._id}`, { max: 30, windowMs: 10 * 60 * 1000, userId: user._id })) return
      const body = req.body || {}
      return res.status(200).json(await reopenDay(db, { user, ip: ctx.ip, date: body.date, branchIds: body.branchIds }))
    }

    return res.status(404).json({ error: 'Not found.' })
  } catch (err) {
    if (err instanceof ClosureError) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra || {}) })
    if (err?.code === 121) { console.error('calendar: collection validator rejected a write'); return res.status(503).json({ error: 'The calendar is not set up on the database yet. Ask your administrator.', code: 'NOT_SET_UP' }) }
    console.error('owner calendar error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not load the calendar.' })
  }
}
