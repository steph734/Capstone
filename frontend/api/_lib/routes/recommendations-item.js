import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { oid, expireStale, isGuardianOf, serializeRecommendation } from '../sessionRecommendations.js'

// GET /api/recommendations/:id -> one recommendation, for the guardian it was sent to.
// An expired one is returned with status 'Expired' so the page can say so.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const rawId = String(req.params?.id || '')
  const asToken = rawId !== 'mine' && !oid(rawId) && /^[w-]{16,60}$/.test(rawId)
  const _id = oid(rawId)
  if (!_id && rawId !== 'mine' && !asToken) return res.status(400).json({ error: 'Invalid recommendation id.' })

  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Patient'] })
    if (!ctx) return
    const { db, user } = ctx

    await expireStale(db).catch((err) => console.error('expireStale:', err.message))

    // GET /api/recommendations/mine: the open recommendations for this guardian's children (Home > Upcoming appointment)
    if (rawId === 'mine') {
      const email = String(user.email || '').toLowerCase()
      const kids = await db.collection('patients').find({ $or: [{ user_id: user._id }, { email }, { guardian_email: email }] }, { projection: { _id: 1 } }).toArray()
      if (!kids.length) return res.status(200).json({ recommendations: [] })
      const rows = await db.collection('session_recommendations').find({ patient_id: { $in: kids.map((k) => k._id) }, status: 'Sent', expires_at: { $gt: new Date() } }).sort({ created_at: -1 }).limit(5).toArray()
      const out = []
      for (const r of rows) {
        const [a, e] = await Promise.all([
          db.collection('appointments').findOne({ _id: r.appointment_id }, { projection: { patient_name: 1 } }),
          db.collection('employees').findOne({ _id: r.therapist_id }, { projection: { first_name: 1, last_name: 1, branch_id: 1, specialty: 1 } }),
        ])
        const br = e?.branch_id ? await db.collection('branchs').findOne({ _id: e.branch_id }, { projection: { branch_name: 1 } }).catch(() => null) : null
        out.push(serializeRecommendation(r, { patientName: a?.patient_name || '', therapistName: e ? [e.first_name, e.last_name].filter(Boolean).join(' ') : '', therapistRole: e?.specialty || '', branchName: br?.branch_name || '' }))
      }
      return res.status(200).json({ recommendations: out })
    }

    const rec = await db.collection('session_recommendations').findOne(asToken ? { public_token: rawId } : { _id })
    // Same answer for "doesn't exist" and "not yours", so ids can't be probed.
    if (!rec || !(await isGuardianOf(db, user, rec.patient_id))) {
      return res.status(404).json({ error: 'Recommendation not found.' })
    }

    const [appt, emp] = await Promise.all([
      db.collection('appointments').findOne({ _id: rec.appointment_id }),
      db.collection('employees').findOne({ _id: rec.therapist_id }, { projection: { first_name: 1, last_name: 1, specialty: 1 } }),
    ])
    return res.status(200).json({
      recommendation: serializeRecommendation(rec, {
        patientName: appt?.patient_name || '',
        therapistName: emp ? [emp.first_name, emp.last_name].filter(Boolean).join(' ') : appt?.therapist_name || '',
        therapistRole: emp?.specialty || appt?.therapist_role || '',
        expired: rec.status === 'Expired' || (rec.status === 'Sent' && rec.expires_at < new Date()),
      }),
    })
  } catch (err) {
    console.error('recommendations/item error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not load the recommendation.' })
  }
}
