// Therapist > Notes & Progress: the patient list with its booking dates, filters, sort and paging.
// Pure helpers (easy to test); the route is routes/therapist-patients-notes.js.

export const SORTS = ['firstName_asc', 'firstName_desc', 'lastName_asc', 'lastName_desc', 'booking_asc', 'booking_desc']
export const TABS = ['all', 'needs_signing', 'signed', 'no_notes']
export const BOOKING_TYPES = ['', 'upcoming', 'past', 'none']
export const MAX_LIMIT = 20
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UPCOMING = new Set(['confirmed', 'pending'])

export const fold = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const clean = (v) => String(v || '').trim()

// "Maria Cruz Santos" -> first "Maria", last "Santos" (the last word); one word -> no last name.
export function splitName(full) {
  const parts = clean(full).split(/\s+/).filter(Boolean)
  if (parts.length < 2) return { firstName: parts[0] || '', lastName: '' }
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] }
}

// "13:00" -> "1:00 PM"; anything else (already "1:00 PM") is returned as typed.
export function fmtTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(clean(t))
  if (!m) return clean(t)
  const h = Number(m[1])
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`
}

const startMs = (day, time) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(clean(time))
  return new Date(`${day}T${m ? `${m[1].padStart(2, '0')}:${m[2]}` : '00:00'}:00+08:00`).getTime()
}

// From one patient's appointments with this therapist: the nearest upcoming one, the latest completed one, and the days
// that count for each filter. `dayOf` turns session_date into a clinic day (YYYY-MM-DD).
export function bookingsOf(appts, now = Date.now(), dayOf = (d) => new Date(d).toISOString().slice(0, 10)) {
  const live = appts.filter((a) => !a.is_archived && a.session_date).map((a) => ({ day: dayOf(a.session_date), time: a.start_time, status: fold(a.status) }))
    .map((a) => ({ ...a, at: startMs(a.day, a.time) })).filter((a) => !Number.isNaN(a.at))
  const upcoming = live.filter((a) => UPCOMING.has(a.status) && a.at >= now).sort((x, y) => x.at - y.at)
  const done = live.filter((a) => a.status === 'completed').sort((x, y) => y.at - x.at)
  const shape = (a) => (a ? { date: a.day, time: fmtTime(a.time), startAt: new Date(a.at).toISOString() } : null)
  return {
    nextBooking: shape(upcoming[0]), lastSession: shape(done[0]),
    upcomingDays: [...new Set(upcoming.map((a) => a.day))], pastDays: [...new Set(done.map((a) => a.day))],
    anyDays: [...new Set(live.filter((a) => a.status !== 'cancelled' && a.status !== 'no show').map((a) => a.day))],
  }
}

export function noteStatusOf(latestNote) {
  if (!latestNote) return 'none'
  return latestNote.status === 'signed' ? 'signed' : 'draft'
}

const tabOf = (r, tab) => tab === 'needs_signing' ? r.noteStatus === 'draft' : tab === 'signed' ? r.noteStatus === 'signed' : tab === 'no_notes' ? r.noteStatus === 'none' : true

// rows: { id, firstName, lastName, diagnosis, noteCount, noteStatus, nextBooking, lastSession, upcomingDays, pastDays, anyDays }
export function queryPatients(rows, { page = 1, limit = 5, tab = 'all', q = '', bookingFrom = '', bookingTo = '', bookingType = '', sort = 'firstName_asc' } = {}) {
  if (bookingFrom && !DATE_RE.test(bookingFrom)) return { error: 'Booking date "from" is not a valid date.' }
  if (bookingTo && !DATE_RE.test(bookingTo)) return { error: 'Booking date "to" is not a valid date.' }
  if (bookingFrom && bookingTo && bookingFrom > bookingTo) return { error: 'The "from" date cannot be after the "to" date.' }
  const type = BOOKING_TYPES.includes(bookingType) ? bookingType : ''
  const tabKey = TABS.includes(tab) ? tab : 'all'
  const needle = fold(q)
  const ranged = Boolean(bookingFrom || bookingTo)
  const inRange = (d) => (!bookingFrom || d >= bookingFrom) && (!bookingTo || d <= bookingTo)
  const bookingOk = (r) => {
    if (type === 'upcoming') return ranged ? r.upcomingDays.some(inRange) : r.upcomingDays.length > 0
    if (type === 'past') return ranged ? r.pastDays.some(inRange) : r.pastDays.length > 0
    if (type === 'none') return ranged ? !r.anyDays.some(inRange) : !r.nextBooking // "Any date": no upcoming booking
    return ranged ? r.anyDays.some(inRange) : true
  }
  // Everything except the tab, so the tab counts stay stable while you switch tabs.
  const base = rows.filter((r) => (!needle || fold(`${r.firstName} ${r.lastName}`).includes(needle) || fold(r.diagnosis).includes(needle)) && bookingOk(r))
  const counts = { all: base.length, needs_signing: base.filter((r) => tabOf(r, 'needs_signing')).length, signed: base.filter((r) => tabOf(r, 'signed')).length, no_notes: base.filter((r) => tabOf(r, 'no_notes')).length }
  const list = base.filter((r) => tabOf(r, tabKey))

  const key = SORTS.includes(sort) ? sort : 'firstName_asc'
  const [primary, dir] = key.split('_')
  const sign = dir === 'desc' ? -1 : 1
  const nameCmp = (a, b, p, o) => fold(a[p]).localeCompare(fold(b[p])) || fold(a[o]).localeCompare(fold(b[o])) || String(a.id).localeCompare(String(b.id))
  const when = (r) => Date.parse((r.nextBooking || r.lastSession).startAt)
  list.sort((a, b) => {
    if (primary === 'firstName') return sign * nameCmp(a, b, 'firstName', 'lastName')
    if (primary === 'lastName') return sign * nameCmp(a, b, 'lastName', 'firstName')
    // Booking date. Soonest: next booking ascending, then patients with only a past session (newest first), then no booking.
    // Latest: next booking or else last session, newest first. Patients with no booking are always last.
    const rank = (r) => (dir === 'asc' ? (r.nextBooking ? 0 : r.lastSession ? 1 : 2) : (r.nextBooking || r.lastSession ? 0 : 2))
    const ra = rank(a), rb = rank(b)
    if (ra !== rb) return ra - rb
    if (ra < 2) { const d = dir === 'asc' && ra === 0 ? when(a) - when(b) : when(b) - when(a); if (d) return d }
    return nameCmp(a, b, 'firstName', 'lastName')
  })
  const size = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(limit, 10) || 5))
  const total = list.length
  const pages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(pages, Math.max(1, Number.parseInt(page, 10) || 1))
  return { items: list.slice((current - 1) * size, current * size), total, page: current, pages, counts }
}

// Records that look like one person entered twice (same name and diagnosis): returns groups of 2+ ids.
export function duplicateGroups(rows) {
  const by = new Map()
  for (const r of rows) {
    const k = `${fold(r.firstName)}|${fold(r.lastName)}|${fold(r.diagnosis)}`
    if (!fold(r.firstName)) continue
    if (!by.has(k)) by.set(k, [])
    by.get(k).push(r)
  }
  return [...by.entries()].filter(([, v]) => v.length > 1).map(([key, v]) => ({ key, name: `${v[0].firstName} ${v[0].lastName}`.trim(), ids: v.map((r) => r.id).sort() }))
}
