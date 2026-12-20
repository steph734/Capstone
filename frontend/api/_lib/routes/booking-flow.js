// /api/booking-flow?action=...  The role is always read from the session, never from the request.
//   Owner      GET  ownerPaymentQueue     POST ownerVerifyPayment { appointmentId }     POST ownerRejectPayment { appointmentId, reason, message }
//   Patient    POST guardianCancel { appointmentId }
//   Patient    GET  guardianBookings      POST guardianResubmitPayment&appointmentId=  (multipart: reference, receipt; header Idempotency-Key)
//   Therapist  POST therapistRespond { appointmentId, action: 'accept'|'decline', reason? }     (the list is GET /api/therapist/requests)
//   Secretary  (a Therapist the Owner made secretary of a branch) uses ownerPaymentQueue / ownerVerifyPayment / ownerRejectPayment for THEIR branch only
//   Therapist  GET  secretaryStatus     GET branchTeam
//   Owner      POST reassignRequest { appointmentId, employeeId }   (a booking the therapist did not answer in 24 hours)
//   any        GET  badge                 the count for the sidebar
import multer from 'multer'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { employeeFor, audit } from '../noteAccess.js'
import { tooManyRequests } from '../rateLimit.js'
import { MAX_RECEIPT_BYTES } from '../paymentProofRules.js'
import { ReviewError } from '../requestReview.js'
import * as flow from '../bookingFlow.js'
import { branchScope, branchEmployeeIds } from '../branchScope.js'
import { branchOfSecretary, branchTeam } from '../branchSecretary.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_RECEIPT_BYTES + 1, files: 1, fields: 4 } }).single('receipt')
const runUpload = (req, res) => new Promise((resolve, reject) => upload(req, res, (err) => {
  if (!err) return resolve()
  const big = err.code === 'LIMIT_FILE_SIZE'
  reject(new ReviewError(big ? 413 : 400, big ? 'FILE_TOO_LARGE' : 'PROOF_REQUIRED', big ? 'That image is larger than 5 MB. Choose a smaller screenshot.' : 'We could not read your upload.'))
}))

const ACTIONS = {
  // A Therapist passes the role check only to be tested again below: they must be the secretary of the booking's branch.
  ownerPaymentQueue: { method: 'GET', roles: ['Owner', 'Manager', 'Therapist'] },
  ownerVerifyPayment: { method: 'POST', roles: ['Owner', 'Manager', 'Therapist', 'Super Admin'] },
  ownerRejectPayment: { method: 'POST', roles: ['Owner', 'Manager', 'Therapist', 'Super Admin'] },
  reassignRequest: { method: 'POST', roles: ['Owner', 'Manager', 'Super Admin'] },
  secretaryStatus: { method: 'GET', roles: ['Therapist'] },
  branchTeam: { method: 'GET', roles: ['Therapist'] },
  guardianBookings: { method: 'GET', roles: ['Patient'] },
  guardianResubmitPayment: { method: 'POST', roles: ['Patient'] },
  guardianCancel: { method: 'POST', roles: ['Patient'] },
  therapistRespond: { method: 'POST', roles: ['Therapist'] },
  badge: { method: 'GET', roles: ['Owner', 'Manager', 'Therapist', 'Patient', 'Super Admin'] },
}

let lastSweep = 0 // the 12h / 22h / 24h reminders also run when someone opens the app, at most every 5 minutes (the daily cron is the safety net)

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  const rule = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null
  if (!rule) return res.status(404).json({ error: 'Not found.' })
  if (req.method !== rule.method) { res.setHeader('Allow', rule.method); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: rule.roles, auditDenied: true, idle: false })
    if (!ctx) return
    const { db, user, ip } = ctx
    res.setHeader('Cache-Control', 'no-store')
    if (rule.method === 'POST' && await tooManyRequests(res, `flow:${user._id}`, { max: 60, windowMs: 10 * 60 * 1000, userId: user._id })) return
    const employee = user.role === 'Therapist' ? await employeeFor(db, user) : null
    // Owner and Manager screens are limited to a branch: the Manager's own, or the one the Owner picked.
    let scope = ['Owner', 'Manager'].includes(user.role) ? branchScope(user, req) : null
    let staff = scope ? await branchEmployeeIds(db, scope) : null
    // A Therapist reaches the payment actions only as the secretary of a branch, and only that branch's employees are in scope.
    const PAYMENT_ACTIONS = ['ownerPaymentQueue', 'ownerVerifyPayment', 'ownerRejectPayment']
    if (user.role === 'Therapist' && PAYMENT_ACTIONS.includes(action)) {
      const mine = await branchOfSecretary(db, user)
      if (!mine) return res.status(403).json({ error: 'You are not a branch secretary.', code: 'NOT_SECRETARY' })
      staff = (await db.collection('employees').find({ branch_id: mine._id }, { projection: { _id: 1 } }).toArray()).map((e) => e._id)
    }
    const log = (what, appt, meta = {}) => audit(db, { user, action: what, patientId: appt?.patient_id || null, ip, meta: { appointment: String(appt?._id), ...meta } }).catch(() => {})
    // the appointment document itself is never sent back
    const reply = (result) => { const out = { ...result }; delete out.appointment; return res.status(200).json({ ok: true, ...out }) }

    if (action === 'badge') {
      if (Date.now() - lastSweep > 5 * 60 * 1000) { lastSweep = Date.now(); flow.sweepTherapistResponses(db).catch((e) => console.error('therapist response sweep failed:', e.message)) }
      // A secretary's Payments badge is the same call with their own branch in scope.
      if (req.query?.scope === 'secretary' && user.role === 'Therapist') { const st = await flow.secretaryStatus(db, user); return res.status(200).json({ count: st.isSecretary ? st.waiting : 0 }) }
      return res.status(200).json({ count: await flow.badgeCount(db, user.role, employee, staff, user) })
    }
    if (action === 'secretaryStatus') return res.status(200).json(await flow.secretaryStatus(db, user))
    if (action === 'branchTeam') {
      const branch = employee?.branch_id ? await db.collection('branchs').findOne({ _id: employee.branch_id }) : null
      return res.status(200).json(branch ? await branchTeam(db, branch) : { manager: null, secretary: null })
    }
    if (action === 'ownerPaymentQueue') return res.status(200).json(await flow.ownerQueue(db, new Date(), staff, user))
    if (action === 'reassignRequest') {
      const out = await flow.reassignRequest(db, user, req.body?.appointmentId, req.body?.employeeId)
      await log('booking_reassigned', out.appointment, { to: String(req.body?.employeeId) })
      return reply(out)
    }
    // Who may check THIS payment: the secretary of its branch, or the Owner / Manager only when the branch has no secretary or shares the check.
    let verifier = null
    if (['ownerVerifyPayment', 'ownerRejectPayment'].includes(action)) verifier = await flow.assertMayVerify(db, user, req.body?.appointmentId)
    if (action === 'guardianBookings') return res.status(200).json(await flow.guardianBookings(db, user))
    if (action === 'guardianCancel') {
      const out = await flow.guardianCancel(db, user, req.body?.appointmentId)
      if (!out.already) await log('booking_cancelled_by_guardian', out.appointment)
      return reply(out)
    }
    if (action === 'ownerVerifyPayment') {
      const received = Number.isInteger(req.body?.receivedCentavos) ? req.body.receivedCentavos : undefined
      const out = await flow.ownerVerify(db, user, req.body?.appointmentId, new Date(), { as: verifier.as, receivedCentavos: received })
      if (!out.already) await log('payment_verified', out.appointment)
      return reply(out)
    }
    if (action === 'ownerRejectPayment') {
      const out = await flow.ownerReject(db, user, req.body?.appointmentId, req.body || {}, new Date(), { as: verifier.as })
      if (!out.already) await log('payment_rejected', out.appointment, { reason: req.body?.reason })
      return reply(out)
    }
    if (action === 'guardianResubmitPayment') {
      const key = String(req.headers['idempotency-key'] || '')
      if (!/^[\w-]{16,80}$/.test(key)) throw new ReviewError(400, 'PROOF_REQUIRED', 'Missing submit key.')
      await runUpload(req, res)
      return reply(await flow.guardianResubmit(db, user, req.query.appointmentId, { reference: req.body?.reference, file: req.file?.buffer, key }))
    }
    // therapistRespond: req.body.action is accept | decline
    const out = await flow.therapistRespond(db, employee, user, req.body?.appointmentId, req.body || {})
    if (!out.already) await log(req.body.action === 'accept' ? 'appointment_accepted' : 'appointment_declined', out.appointment)
    return reply(out)
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error(`booking-flow ${action}:`, err)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
