// Month-to-date attendance for the Owner Staff page: one pass over the scans for all listed employees.
// Rate = on-time days / scheduled days. A scheduled day is Mon-Fri (not a day with approved leave), up to yesterday, or today once a time in exists.
import { Attendance } from './models/attendance.js'
import { LeaveRequest } from './models/leaveRequest.js'
import { SHIFT, WORK_WEEKDAYS, addDays, dayKey, isWorkday, secOfDay } from './attendanceRules.js'

// Monday of the week that contains `key`.
export const weekStart = (key) => { const dow = new Date(`${key}T00:00:00Z`).getUTCDay(); return addDays(key, -((dow + 6) % 7)) }

// -> Map(employeeId string -> { present, late, absent, week: ['present'|'late'|'absent'|'none' x5], presentToday, clockedIn })
export async function summariesFor(employees, now = new Date()) {
  const out = new Map()
  if (!employees.length) return out
  const today = dayKey(now)
  const monthStart = `${today.slice(0, 7)}-01`
  const wk = weekStart(today)
  const from = monthStart < wk ? monthStart : wk
  const ids = employees.map((e) => e._id)
  const scans = await Attendance.find({ employee: { $in: ids }, attendance_date: { $gte: from, $lte: today }, is_archived: { $ne: true } }).select('employee type attendance_date scanned_at').lean()
  const leaves = await LeaveRequest.find({ employee: { $in: ids }, status: 'approved', is_archived: { $ne: true }, end_date: { $gte: new Date(`${from}T00:00:00Z`) } }).select('employee start_date end_date').lean()

  const inBy = new Map(); const outToday = new Set()
  for (const s of scans) {
    const id = String(s.employee)
    if (s.type === 'time_in') { if (!inBy.has(id)) inBy.set(id, new Map()); const m = inBy.get(id); if (!m.has(s.attendance_date)) m.set(s.attendance_date, s.scanned_at) }
    else if (s.attendance_date === today) outToday.add(id)
  }
  const leaveBy = new Map()
  for (const l of leaves) {
    const id = String(l.employee); if (!leaveBy.has(id)) leaveBy.set(id, new Set())
    for (let k = dayKey(l.start_date); k <= dayKey(l.end_date); k = addDays(k, 1)) leaveBy.get(id).add(k)
  }

  for (const e of employees) {
    const id = String(e._id)
    const ins = inBy.get(id) || new Map(); const leave = leaveBy.get(id) || new Set()
    const hired = e.hired_at ? dayKey(e.hired_at) : monthStart
    let present = 0, late = 0, absent = 0
    for (let k = monthStart > hired ? monthStart : hired; k <= today; k = addDays(k, 1)) {
      if (!isWorkday(k) || leave.has(k)) continue
      const t = ins.get(k)
      if (t) { if (secOfDay(t) > SHIFT.startSec) late += 1; else present += 1 } else if (k < today) absent += 1
    }
    const week = WORK_WEEKDAYS.map((_, i) => {
      const k = addDays(wk, i)
      if (k > today || leave.has(k) || k < hired) return 'none'
      const t = ins.get(k)
      if (t) return secOfDay(t) > SHIFT.startSec ? 'late' : 'present'
      return k < today ? 'absent' : 'none'
    })
    out.set(id, { present, late, absent, week, presentToday: ins.has(today), clockedIn: ins.has(today) && !outToday.has(id) })
  }
  return out
}
