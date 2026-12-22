// GET /api/patient/assigned-exercises -> every game assigned to the signed-in patient (session + home practice).
// The patient is always the one linked to the session's own account; nothing is read from the query or body.
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { pickPatientByEmail } from '../resolvePatient.js'
import { assignedExercisesFor } from '../assignedExercises.js'

export default async function patientAssignedExercises(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Patient'] })
    if (!ctx) return
    const patient = await pickPatientByEmail(ctx.db, ctx.user.email)
    if (!patient) return res.status(404).json({ error: 'No patient record is linked to this account yet.' })
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).json({ ...(await assignedExercisesFor(ctx.db, patient)), patientName: patient.first_name || '' })
  } catch (err) {
    console.error('patient/assigned-exercises:', err)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
