// A therapist's weekly hours: employees.availability = [{ day: 'Mon', start: '08:00', end: '17:00', off: false }].
// Pure rules shared by the server and the browser (no imports). A therapist who never set hours has no restriction;
// once set, a booking must start and end inside that day's hours.
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const HM = /^([01]\d|2[0-3]):[0-5]\d$/

export const hasWeeklyHours = (availability) => Array.isArray(availability) && availability.length > 0
export const dayOfDate = (date) => DAYS[(new Date(date).getUTCDay() + 6) % 7] // booking dates are stored as UTC calendar days

export function addHour(start) {
  const [h, m] = String(start).split(':').map(Number)
  return `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function insideWeeklyHours(availability, date, start, end) {
  if (!hasWeeklyHours(availability)) return true
  const day = availability.find((d) => d.day === dayOfDate(date))
  if (!day || day.off) return false
  return String(start) >= day.start && String(end || addHour(start)) <= day.end
}

// -> { value: [7 days] } or { error }
export function cleanAvailability(input) {
  if (!Array.isArray(input) || input.length > 7) return { error: 'Send one entry for each day.' }
  const seen = new Map()
  for (const d of input) {
    if (!d || !DAYS.includes(d.day) || seen.has(d.day)) return { error: 'Send one entry for each day.' }
    const off = d.off === true
    const start = String(d.start || '08:00')
    const end = String(d.end || '17:00')
    if (!HM.test(start) || !HM.test(end)) return { error: `Check the ${d.day} hours.` }
    if (!off && start >= end) return { error: `On ${d.day} the end time must be after the start time.` }
    seen.set(d.day, { day: d.day, start, end, off })
  }
  return { value: DAYS.map((day) => seen.get(day) || { day, start: '08:00', end: '17:00', off: true }) }
}
