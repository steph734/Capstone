import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { BRANCH_STAFF, branchScope, scopedDb } from '../branchScope.js'

// GET /api/owner/patients -> every record in the `patients` collection, with
// the therapist / branch / session figures derived from `appointments` (there
// is no direct "assigned therapist" field on a patient; whoever they last
// booked with is their therapist). Owner and Super Admin only.
//
// Clinical status (Active / Needs Review / Critical) isn't tracked anywhere,
// so `status` is based only on activity: Active (a session in the last 60
// days or one booked ahead), Inactive, or New (never booked). SOAP notes are
// encrypted and never returned here.

const ACTIVE_WINDOW_DAYS = 60
const CANCELLED = new Set(['cancelled', 'declined', 'rejected'])

export const SORTS = ['firstName_asc', 'firstName_desc', 'lastName_asc', 'lastName_desc']
export const MAX_LIMIT = 50
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
// Lowercase, accent-free text for sorting and searching ("Ángel" sorts and matches as "angel").
export const fold = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

// Applies the page's filters, sort and paging to the full list. Pure, so it is easy to test.
//   status: All | Active | Inactive | New     branch: name or ''     q: free text (name, condition, guardian)
//   bookingFrom / bookingTo: YYYY-MM-DD (clinic days). A patient matches when ANY appointment date falls inside.
export function queryPatients(list, { page = 1, limit = 6, status = '', branch = '', q = '', bookingFrom = '', bookingTo = '', sort = 'firstName_asc' } = {}) {
  if (bookingFrom && !DATE_RE.test(bookingFrom)) return { error: 'Booking date "from" is not a valid date.' }
  if (bookingTo && !DATE_RE.test(bookingTo)) return { error: 'Booking date "to" is not a valid date.' }
  if (bookingFrom && bookingTo && bookingFrom > bookingTo) return { error: 'The "from" date cannot be after the "to" date.' }
  const needle = fold(q)
  const key = SORTS.includes(sort) ? sort : 'firstName_asc'
  const [primary, dir] = key.split('_')
  const other = primary === 'firstName' ? 'lastName' : 'firstName'
  const sign = dir === 'desc' ? -1 : 1
  const rows = list.filter((p) => {
    if (status && status !== 'All' && p.status !== status) return false
    if (branch && branch !== 'All' && p.branch !== branch) return false
    if (needle && !(fold(p.name).includes(needle) || fold(p.condition).includes(needle) || fold(p.guardian).includes(needle))) return false
    if (bookingFrom || bookingTo) {
      if (!(p.bookingDays || []).some((d) => (!bookingFrom || d >= bookingFrom) && (!bookingTo || d <= bookingTo))) return false
    }
    return true
  })
  rows.sort((a, b) => sign * fold(a[primary]).localeCompare(fold(b[primary])) || fold(a[other]).localeCompare(fold(b[other])) || String(a.id).localeCompare(String(b.id)))
  const size = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(limit, 10) || 6))
  const total = rows.length
  const pages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(pages, Math.max(1, Number.parseInt(page, 10) || 1))
  return { items: rows.slice((current - 1) * size, current * size), total, page: current, pages }
}

const dayIso = (d) => { const t = new Date(d); return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10) }
const fullName = (...parts) => parts.filter(Boolean).join(' ').trim()

function ageFrom(birthdate) {
  if (!birthdate) return null
  const b = new Date(birthdate)
  if (Number.isNaN(b.getTime())) return null
  const now = new Date()
  let age = now.getFullYear() - b.getFullYear()
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age -= 1
  return age
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: BRANCH_STAFF })
    if (!ctx) return
    const db = scopedDb(ctx.db, branchScope(ctx.user, req))

    const [patients, appts, employees, branches] = await Promise.all([
      db.collection('patients').find({}).toArray(),
      db.collection('appointments').find(
        { patient_id: { $ne: null } },
        { projection: { patient_id: 1, employee_id: 1, session_date: 1, status: 1, condition: 1, therapist_name: 1, patient_photo_url: 1, is_archived: 1 } }
      ).toArray(),
      db.collection('employees').find({}, { projection: { first_name: 1, last_name: 1, branch_id: 1 } }).toArray(),
      db.collection('branchs').find({}, { projection: { branch_name: 1 } }).toArray(),
    ])
    const branchName = new Map(branches.map((b) => [String(b._id), b.branch_name]))
    const empById = new Map(employees.map((e) => [String(e._id), e]))

    const byPatient = new Map()
    for (const a of appts) {
      const key = String(a.patient_id)
      if (!byPatient.has(key)) byPatient.set(key, [])
      byPatient.get(key).push(a)
    }

    const today = dayIso(new Date())
    const cutoff = dayIso(Date.now() - ACTIVE_WINDOW_DAYS * 86400000)
    const list = patients.map((p) => {
      const mine = (byPatient.get(String(p._id)) || []).filter((a) => !a.is_archived && !CANCELLED.has(String(a.status || '').toLowerCase()))
      mine.sort((a, b) => String(dayIso(a.session_date)).localeCompare(String(dayIso(b.session_date))))
      const past = mine.filter((a) => dayIso(a.session_date) && dayIso(a.session_date) <= today)
      const future = mine.filter((a) => dayIso(a.session_date) && dayIso(a.session_date) > today)
      const latest = mine[mine.length - 1] || null
      const emp = latest?.employee_id ? empById.get(String(latest.employee_id)) : null
      const lastVisit = past.length ? dayIso(past[past.length - 1].session_date) : null
      const status = !mine.length ? 'New' : future.length || (lastVisit && lastVisit >= cutoff) ? 'Active' : 'Inactive'
      return {
        id: String(p._id),
        name: fullName(p.first_name, p.last_name) || 'Unknown',
        firstName: String(p.first_name || '').trim(),
        lastName: String(p.last_name || '').trim(),
        bookingDays: [...new Set(mine.map((a) => dayIso(a.session_date)).filter(Boolean))],
        age: ageFrom(p.birthdate),
        gender: p.gender || null,
        condition: [...mine].reverse().map((a) => a.condition).find((c) => c && c !== 'Other') || [...mine].reverse().map((a) => a.condition).find(Boolean) || '',
        status,
        branch: emp?.branch_id ? branchName.get(String(emp.branch_id)) || '' : '',
        therapist: emp ? fullName(emp.first_name, emp.last_name) : latest?.therapist_name || '',
        avatar: p.profile_photo?.url || (typeof p.profile_photo === 'string' ? p.profile_photo : null) || [...mine].reverse().map((a) => a.patient_photo_url).find(Boolean) || null,
        lastVisit,
        nextSession: future.length ? dayIso(future[0].session_date) : null,
        sessions: mine.length,
        guardian: fullName(p.guardian_first_name, p.guardian_last_name) || '',
        guardianRelationship: p.guardian_relationship || '',
        contact: p.guardian_contact_number || p.contact_number || '',
        email: p.guardian_email || p.email || '',
        address: p.address || '',
        joined: p.created_at ? dayIso(p.created_at) : null,
      }
    })

    res.setHeader('Cache-Control', 'no-store')
    const branchList = branches.map((b) => b.branch_name).filter(Boolean).sort()
    // ?page= asks for one page (filters and sort are applied here); without it the whole list comes back as before.
    if (req.query?.page !== undefined || req.query?.limit !== undefined) {
      const out = queryPatients(list, { ...req.query, bookingFrom: req.query.bookingFrom, bookingTo: req.query.bookingTo })
      if (out.error) return res.status(400).json({ error: out.error })
      const counts = { total: list.length, active: list.filter((x) => x.status === 'Active').length, inactive: list.filter((x) => x.status === 'Inactive').length, new: list.filter((x) => x.status === 'New').length }
      return res.json({ ...out, items: out.items.map(({ bookingDays, ...rest }) => rest), counts, branches: branchList })
    }
    return res.json({ patients: [...list].sort((a, b) => a.name.localeCompare(b.name)).map(({ bookingDays, ...rest }) => rest), branches: branchList })
  } catch (err) {
    console.error('owner patients error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not load patients.' })
  }
}
