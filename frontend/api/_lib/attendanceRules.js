// Attendance rules shared by the scanner, "My Attendance" and the nightly check. Pure (no database), all times Asia/Manila.
export const CLINIC_TZ = 'Asia/Manila'
// One assumed shift for every branch. Change here (or read per branch later).
export const SHIFT = { startSec: 8 * 3600, endSec: 17 * 3600 }
export const WORK_WEEKDAYS = [1, 2, 3, 4, 5] // Mon to Fri
export const LATE_STREAK_EVERY = 5
export const ABSENT_MIN_DAYS = 2
export const LOOKBACK_DAYS = 30

const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const partsFmt = new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TZ, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
export const dayKey = (d = new Date()) => keyFmt.format(new Date(d))
export function secOfDay(d) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(d)).map((x) => [x.type, x.value]))
  return Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second)
}
export const addDays = (key, n) => { const d = new Date(`${key}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const isWorkday = (key) => WORK_WEEKDAYS.includes(new Date(`${key}T00:00:00Z`).getUTCDay())
export const shortDay = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
export const dateList = (keys) => {
  const s = keys.map(shortDay)
  return s.length <= 1 ? s.join('') : `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}`
}

// Time in: before 8:00:00 early, exactly 8:00:00 on time, after it late. Time out: 5:00:00 PM or later done, else leaving early.
export function timingIn(sec) { return sec < SHIFT.startSec ? 'early' : sec === SHIFT.startSec ? 'on_time' : 'late' }
export function timingOut(sec) { return sec >= SHIFT.endSec ? 'done' : 'leaving_early' }
export const minutesLate = (sec) => Math.max(0, Math.ceil((sec - SHIFT.startSec) / 60))
export const minutesEarlyOut = (sec) => Math.max(0, Math.ceil((SHIFT.endSec - sec) / 60))

// Days that do not count: Sunday/Saturday, a closed day, a day with approved leave.
// days: scheduled-day check; timeIn: Map day -> time-in Date; leaveDays/closedDays: Set of day keys.
// -> { count, dates } of consecutive late days ending at the latest day with a time in (oldest first). A skipped day neither breaks nor adds.
export function lateStreak({ today, timeIn, approvedLeave = new Set(), closed = new Set(), lookback = 60 }) {
  const dates = []
  for (let i = 0; i < lookback; i += 1) {
    const k = addDays(today, -i)
    if (!isWorkday(k) || closed.has(k) || approvedLeave.has(k)) continue
    const t = timeIn.get(k)
    if (!t) { if (i === 0) continue; break } // no time in today yet: look at the days before; an earlier gap ends the streak
    if (secOfDay(t) > SHIFT.startSec) dates.unshift(k)
    else break
  }
  return { count: dates.length, dates }
}

// Scheduled days with no time in and no leave request (pending or approved) or closure. Today is only included when includeToday.
export function absentDays({ today, from, timeIn, leave = new Set(), closed = new Set(), includeToday = false }) {
  const out = []
  const last = includeToday ? today : addDays(today, -1)
  for (let k = from; k <= last; k = addDays(k, 1)) {
    if (!isWorkday(k) || closed.has(k) || leave.has(k) || timeIn.has(k)) continue
    out.push(k)
  }
  return out
}

// Day keys covered by leave requests {start_date, end_date, status}; statuses = which ones count.
export function leaveDaySet(requests, statuses) {
  const set = new Set()
  for (const r of requests) {
    if (!statuses.includes(r.status)) continue
    const a = dayKey(r.start_date); const b = dayKey(r.end_date)
    for (let k = a; k <= b && set.size < 2000; k = addDays(k, 1)) set.add(k)
  }
  return set
}

export const absentMessage = (n) => `You were absent ${n} days without leave. Please send a leave request.`
