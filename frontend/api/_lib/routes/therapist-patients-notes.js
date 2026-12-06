// GET /api/therapist/patients-notes?page&limit&tab&q&bookingFrom&bookingTo&bookingType&sort&selected
// The therapist's own patients for Notes & Progress, one page at a time, with the next booking and last session of each.
// Only patients with an appointment with the signed-in therapist (or one they added themselves) are ever returned, and the
// therapist comes from the session, never from the query string. No note text is read.
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { employeeFor } from '../noteAccess.js'
import { realBookingsOnly, dateKeyOf } from '../bookingCore.js'
import { queryPatients, bookingsOf, noteStatusOf, splitName, duplicateGroups } from '../therapistPatientsQuery.js'

const strip = ({ upcomingDays, pastDays, anyDays, ...rest }) => rest

export async function buildRows(db, employee, now = Date.now()) {
  const appts = await db.collection('appointments').find({ employee_id: employee._id, patient_id: { $ne: null }, ...realBookingsOnly },
    { projection: { patient_id: 1, patient_name: 1, condition: 1, session_date: 1, start_time: 1, status: 1, is_archived: 1 } }).toArray()
  const byPatient = new Map()
  for (const a of appts) {
    const k = String(a.patient_id)
    if (!byPatient.has(k)) byPatient.set(k, { id: a.patient_id, appts: [] })
    byPatient.get(k).appts.push(a)
  }
  const ids = [...byPatient.values()].map((v) => v.id)
  const patients = await db.collection('patients').find({ _id: { $in: ids } }, { projection: { first_name: 1, last_name: 1 } }).toArray()
  const pById = new Map(patients.map((p) => [String(p._id), p]))
  const notes = await db.collection('therapy_notes').find({ employee_id: employee._id, patient_id: { $in: ids }, addendum_to: null, voided: { $ne: true }, is_archived: { $ne: true } },
    { projection: { patient_id: 1, status: 1, session_date: 1, created_at: 1 } }).sort({ session_date: -1, created_at: -1 }).toArray()
  const noteBy = new Map()
  for (const n of notes) {
    const k = String(n.patient_id)
    const cur = noteBy.get(k) || { count: 0, latest: n }
    cur.count += 1
    noteBy.set(k, cur)
  }
  return [...byPatient.entries()].map(([k, v]) => {
    const p = pById.get(k) || {}
    const latest = [...v.appts].sort((a, b) => new Date(b.session_date) - new Date(a.session_date))[0]
    const name = p.first_name || p.last_name ? { firstName: String(p.first_name || '').trim(), lastName: String(p.last_name || '').trim() } : splitName(latest.patient_name)
    const nb = noteBy.get(k)
    return {
      id: k, ...name, diagnosis: latest.condition || v.appts.map((a) => a.condition).find(Boolean) || '',
      noteCount: nb ? nb.count : 0, noteStatus: noteStatusOf(nb ? nb.latest : null),
      ...bookingsOf(v.appts.filter((a) => !a.is_archived), now, dateKeyOf),
    }
  })
}

// Best effort: tell the owner when two patient records look like the same person. Nothing is merged.
async function flagDuplicates(db, employee, rows) {
  const groups = duplicateGroups(rows)
  for (const g of groups) {
    const key = `${employee._id}|${g.key}`
    const r = await db.collection('duplicate_patient_flags').updateOne({ key }, { $setOnInsert: { key, employee_id: employee._id, name: g.name, patient_ids: g.ids, created_at: new Date(), status: 'open' } }, { upsert: true })
    if (r.upsertedCount) await db.collection('notifications').insertOne({ role: 'Owner', type: 'duplicate_patient', title: 'Possible duplicate patient', body: `${g.name} appears more than once in a therapist's list. Please review.`, created_at: new Date(), read: false }).catch(() => {})
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Therapist'], auditDenied: true })
    if (!ctx) return
    const { db, user } = ctx
    const employee = await employeeFor(db, user)
    if (!employee) return res.status(403).json({ error: 'Your account is not linked to a staff record.' })
    const q = req.query || {}
    const rows = await buildRows(db, employee)
    const out = queryPatients(rows, { page: q.page, limit: q.limit, tab: q.tab, q: q.q, bookingFrom: q.bookingFrom, bookingTo: q.bookingTo, bookingType: q.bookingType, sort: q.sort })
    if (out.error) return res.status(400).json({ error: out.error })
    const selected = q.selected ? rows.find((r) => r.id === String(q.selected)) : null
    flagDuplicates(db, employee, rows).catch((e) => console.error('duplicate flag:', e.message))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ ...out, items: out.items.map(strip), selected: selected ? strip(selected) : null, totalPatients: rows.length })
  } catch (err) {
    console.error('therapist/patients-notes error:', err)
    return res.status(err.status || 500).json({ error: 'Could not load your patients.' })
  }
}
