// Therapist (own appointments) or Owner:
//   POST /api/reschedule/appointments/:id                  { reasonCode, message }   send a request
//   POST /api/reschedule/appointments/:id/resend | cancel | cancel-appointment
// Guardian (signed in; ownership comes from the session):
//   GET  /api/reschedule/requests?reschedule=&t=           my open requests
//   GET  /api/reschedule/requests/:id/therapists           other therapists who can take it (name, role, photo, next open)
//   GET  /api/reschedule/requests/:id/slots?month=YYYY-MM&therapist=<id>
//   POST /api/reschedule/requests/:id/confirm              { date, start, therapistId? }
// Therapist: POST /api/reschedule/appointments/:id/seen    opened a reassigned appointment
import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { employeeFor } from '../noteAccess.js'
import { tooManyRequests } from '../rateLimit.js'
import * as R from '../reschedule.js'

const route = (roles, fn) => async (req, res) => {
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles, auditDenied: true })
    if (!ctx) return
    res.setHeader('Cache-Control', 'no-store')
    await fn(req, res, ctx)
  } catch (err) {
    if (err instanceof R.RescheduleError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra })
    if (err?.code === 121) { console.error('reschedule: validator rejected the status. Run api/_lib/seeders/addRescheduleStatus.js --apply'); return res.status(503).json({ error: 'Rescheduling is not set up on the database yet. Ask your administrator.', code: 'NOT_SET_UP' }) }
    console.error('reschedule error:', err)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
const allow = (req, res, m) => { if (req.method === m) return true; res.setHeader('Allow', m); res.status(405).json({ error: 'Method not allowed' }); return false }

export const staffAction = route(['Therapist', 'Owner'], async (req, res, { db, user, ip }) => {
  if (!allow(req, res, 'POST')) return
  const { id, action = 'request' } = req.params
  const appt = /^[a-f0-9]{24}$/i.test(id) ? await db.collection('appointments').findOne({ _id: new ObjectId(id) }) : null
  if (!appt) return res.status(404).json({ error: 'Appointment not found.' })
  if (user.role === 'Therapist') {
    const employee = await employeeFor(db, user)
    if (!employee || String(appt.employee_id) !== String(employee._id)) return res.status(403).json({ error: 'This appointment belongs to another therapist.', code: 'NOT_YOUR_APPOINTMENT' })
  }
  if (action === 'seen') return res.status(200).json(await R.markReassignmentSeen(db, appt))
  if (action === 'request' || action === 'resend') {
    if (await tooManyRequests(res, `reschedule:${user._id}`, { max: 10, windowMs: 60 * 60 * 1000, userId: user._id })) return
  }
  const args = { appt, user, ip }
  if (action === 'request') return res.status(201).json(await R.requestReschedule(db, { ...args, input: req.body || {} }))
  if (action === 'resend') return res.status(200).json(await R.resend(db, args))
  if (action === 'cancel') return res.status(200).json(await R.cancelRequest(db, args))
  if (action === 'cancel-appointment') return res.status(200).json(await R.cancelAppointment(db, args))
  return res.status(404).json({ error: 'Not found.' })
})

export const guardianList = route(['Patient'], async (req, res, { db, user, ip }) => {
  if (!allow(req, res, 'GET')) return
  return res.status(200).json(await R.guardianOpen(db, user, { token: String(req.query?.t || ''), requestId: String(req.query?.reschedule || ''), ip }))
})
export const guardianSlots = route(['Patient'], async (req, res, { db, user }) => {
  if (!allow(req, res, 'GET')) return
  return res.status(200).json(await R.guardianSlots(db, user, req.params.id, String(req.query?.month || ''), new Date(), String(req.query?.therapist || '')))
})
export const guardianTherapists = route(['Patient'], async (req, res, { db, user }) => {
  if (!allow(req, res, 'GET')) return
  return res.status(200).json(await R.guardianTherapists(db, user, req.params.id))
})
export const guardianConfirm = route(['Patient'], async (req, res, { db, user, ip }) => {
  if (!allow(req, res, 'POST')) return
  if (await tooManyRequests(res, `reschedule-confirm:${user._id}`, { max: 20, windowMs: 10 * 60 * 1000, userId: user._id })) return
  return res.status(200).json(await R.guardianConfirm(db, user, req.params.id, req.body || {}, { ip }))
})
