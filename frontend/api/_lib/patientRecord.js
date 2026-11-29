// Which `patients` document is "me" for a signed-in Patient account. Used by My Profile and Home.
// One account can hold several records (children, or the same person registered twice), so:
//   1. the records of this account: patients.user_id, or the same email
//   2. among them, the one with the account holder's own name (the most used one if there are several)
//   3. otherwise the record the app already treats as active (resolvePatient.js)
// The choice is always made on the server from the session; no patient id is read from the request.
import { pickPatientByEmail } from './resolvePatient.js'

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const recordName = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(' ')
export const isSelf = (p, user) => Boolean(p) && (norm(recordName(p)) === norm(user.full_name) || norm([p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ')) === norm(user.full_name))

export async function accountRecords(db, user) {
  const email = String(user.email || '').trim()
  const rows = await db.collection('patients').find({ $or: [{ user_id: user._id }, ...(email ? [{ email: { $regex: `^${escapeRe(email)}$`, $options: 'i' } }] : [])] }).toArray()
  return rows.filter((p) => p.status !== 'archived')
}

export async function activeRecord(db, user, rows = null) {
  const records = rows || await accountRecords(db, user)
  if (records.length <= 1) return records[0] || null
  const self = records.filter((p) => isSelf(p, user))
  if (self.length === 1) return self[0]
  if (self.length > 1) {
    const used = await db.collection('appointments').aggregate([
      { $match: { patient_id: { $in: self.map((p) => p._id) } } }, { $group: { _id: '$patient_id', n: { $sum: 1 }, last: { $max: '$created_at' } } },
    ]).toArray()
    const score = (p) => { const u = used.find((x) => String(x._id) === String(p._id)); return [u?.n || 0, new Date(u?.last || p.created_at || 0).getTime()] }
    return [...self].sort((a, b) => score(b)[0] - score(a)[0] || score(b)[1] - score(a)[1])[0]
  }
  const picked = await pickPatientByEmail(db, user.email)
  return records.find((p) => String(p._id) === String(picked?._id)) || [...records].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))[0]
}
