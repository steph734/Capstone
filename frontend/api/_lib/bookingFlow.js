// Server side of the booking approval flow (see bookingFlowRules.js for the stages).
// Every change is a conditional update, so doing it twice never changes timestamps or sends a second notice.
import { ObjectId } from 'mongodb'
import { activeSlotFilter, slotKey, extendSlotLock, releaseSlotLock, markAvailability, expireStaleHolds, dateKeyOf } from './bookingCore.js'
import { reviewQr } from './paymentAttempts.js'
import { audit as paymentAudit, submitProof } from './paymentProof.js'
import { notifyPatient, notifyOwners, notifyTherapist, notifyGuardianInApp, sessionWhen } from './paymentNotifications.js'
import { validateReference } from './paymentProofRules.js'
import { ONLINE_AMOUNT_CENTAVOS } from './pricing.js'
import { ReviewError, latestAttempt, acceptAppointment, declineAppointment, recordTherapistResponse } from './requestReview.js'
import { stageOf, validateOwnerReject, OWNER_REJECT_REASONS, REJECT_HOLD_HOURS, GUARDIAN_LABELS, pesoFromCentavos } from './bookingFlowRules.js'
import { clinicForEmployee } from './clinicAddress.js'
import { accountRecords } from './patientRecord.js'
import { liveBookings } from './patientBookings.js'
import { buildTherapistRequestEmail, sendTracked } from './reviewEmails.js'
import { mayVerify, modeOf, secretaryView, branchOfSecretary } from './branchSecretary.js'
import { sendEmail } from './brevo.js'
import { acquireSlotLock } from './bookingCore.js'

const isId = (s) => /^[a-f0-9]{24}$/i.test(String(s || ''))
const METHOD = { gcash: 'GCash QR', paymaya: 'Maya QR', gotyme: 'GoTyme QR', card: 'Card' }
const sessionStart = (a) => new Date(`${dateKeyOf(a.session_date)}T${a.start_time || '00:00'}:00+08:00`)
const centavos = (attempt) => attempt?.amount_centavos ?? Math.round(Number(attempt?.amount || 0) * 100)

async function appointmentById(db, id) {
  const a = isId(id) ? await db.collection('appointments').findOne({ _id: new ObjectId(String(id)) }) : null
  if (!a) throw new ReviewError(404, 'NOT_FOUND', 'Appointment not found.')
  return a
}
// Holds that ran out are released whenever someone opens one of these lists (the daily cron is the safety net).
const releaseDue = (db, now) => expireStaleHolds(db, now).catch((e) => console.error('expireStaleHolds failed:', e.message))

const RESPONSE_HOURS = 24
const HOUR = 3600 * 1000
const personName = (u) => u?.full_name || u?.name || u?.email || 'the branch'
const branchOfAppointment = async (db, a) => {
  const emp = a.employee_id ? await db.collection('employees').findOne({ _id: a.employee_id }, { projection: { branch_id: 1 } }) : null
  return emp?.branch_id ? db.collection('branchs').findOne({ _id: emp.branch_id }) : null
}

// The ONE check behind every payment list action: who may confirm or reject this payment (see branchSecretary.mayVerify).
// The user, role and branch come from the session and the booking, never from the request body.
export async function assertMayVerify(db, user, appointmentId) {
  const a = await appointmentById(db, appointmentId)
  const branch = await branchOfAppointment(db, a)
  const v = mayVerify(branch, user)
  if (!v.ok) throw new ReviewError(403, v.code, v.message)
  if (v.as === 'secretary' && owns(a, user)) throw new ReviewError(403, 'OWN_CHILD', 'You cannot check the payment for your own child. The Owner will check it.')
  return { as: v.as, branch, appointment: a }
}

// The secretary of the branch (or null): the sidebar tag, the banner and the Payments page read this.
export async function secretaryStatus(db, user, now = new Date()) {
  const branch = await branchOfSecretary(db, user)
  if (!branch) return { isSecretary: false }
  const staff = (await db.collection('employees').find({ branch_id: branch._id }, { projection: { _id: 1 } }).toArray()).map((e) => e._id)
  const [view, waiting] = await Promise.all([
    secretaryView(db, branch),
    db.collection('appointments').countDocuments({ status: 'Pending', payment_state: 'pending_verification', is_archived: { $ne: true }, employee_id: { $in: staff } }),
  ])
  return { isSecretary: true, branchId: String(branch._id), branchName: branch.branch_name, mode: modeOf(branch), waiting, assignedAt: view?.assignedAt || null, assignedByName: view?.assignedByName || 'the Owner' }
}

/* ───────── Owner ───────── */
export async function assertInBranch(db, appointmentId, staff = []) {
  const a = await appointmentById(db, appointmentId)
  if (!staff.some((id) => String(id) === String(a.employee_id))) throw new ReviewError(403, 'FORBIDDEN_BRANCH', 'This booking belongs to another branch.')
}

export async function ownerQueue(db, now = new Date(), staff = null, user = null) {
  await releaseDue(db, now)
  const appts = await db.collection('appointments').find({ status: 'Pending', payment_state: 'pending_verification', is_archived: { $ne: true }, ...(staff ? { employee_id: { $in: staff } } : {}) }).sort({ created_at: -1 }).limit(100).toArray()
  const [employees, branches] = await Promise.all([
    db.collection('employees').find({}, { projection: { branch_id: 1 } }).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1, secretary: 1, payment_verification: 1, manager_user_id: 1 } }).toArray(),
  ])
  const branchName = new Map(branches.map((b) => [String(b._id), b.branch_name]))
  const branchDoc = new Map(branches.map((b) => [String(b._id), b]))
  const branchIdOf = new Map(employees.map((e) => [String(e._id), String(e.branch_id)]))
  const branchOf = new Map(employees.map((e) => [String(e._id), branchName.get(String(e.branch_id))]))
  const secretaryName = new Map()
  for (const b of branches) if (b.secretary?.employee_id) secretaryName.set(String(b._id), (await secretaryView(db, b))?.name || 'the secretary')
  const items = []
  for (const a of appts) {
    const attempt = await latestAttempt(db, a._id)
    if (!attempt || attempt.status !== 'pending_verification') continue
    const ref = validateReference(attempt.reference_digits || attempt.provider_ref, attempt.method)
    const reused = ref.digits ? await db.collection('payment_attempts').findOne({ reference_digits: ref.digits, method: attempt.method, _id: { $ne: attempt._id }, status: { $in: ['pending_verification', 'succeeded'] } }, { projection: { _id: 1 } }) : null
    const amount = centavos(attempt)
    const paidAt = attempt.proof_submitted_at || attempt.qr_submitted_at || null
    items.push({
      id: String(a._id), patientName: a.patient_name || 'Patient', guardianName: a.guardian_name || '', contact: a.contact_number || '', avatar: a.patient_photo_url || null,
      therapistName: a.therapist_name || '', service: a.session_type ? `${a.session_type} Therapy` : a.therapist_role || 'Therapy session',
      branch: branchOf.get(String(a.employee_id)) || 'Main Clinic', branchId: branchIdOf.get(String(a.employee_id)) || null,
      handledBy: secretaryName.get(branchIdOf.get(String(a.employee_id))) || null,
      canReview: user ? (() => { const b = branchDoc.get(branchIdOf.get(String(a.employee_id))); return mayVerify(b, user).ok && !(mayVerify(b, user).as === 'secretary' && owns(a, user)) })() : true,
      date: a.session_date, start: a.start_time, end: a.end_time, requestedAt: a.created_at,
      feeCentavos: ONLINE_AMOUNT_CENTAVOS, holdExpiresAt: a.hold_expires_at || null,
      proof: {
        attemptId: String(attempt._id), method: attempt.method, methodLabel: METHOD[attempt.method] || 'QR', referenceNo: attempt.reference_display || attempt.provider_ref || null,
        amountCentavos: amount, paidAt, receiptUrl: attempt.receipt_id ? `/api/payments/${attempt._id}/receipt` : null,
      },
      // Help for the Owner. They never block the buttons.
      checks: [
        { id: 'amount', ok: amount >= ONLINE_AMOUNT_CENTAVOS, label: amount >= ONLINE_AMOUNT_CENTAVOS ? `Amount matches the fee (${pesoFromCentavos(ONLINE_AMOUNT_CENTAVOS)})` : `Amount is below the fee (${pesoFromCentavos(ONLINE_AMOUNT_CENTAVOS)})` },
        { id: 'reference', ok: ref.ok && !reused, label: !ref.ok ? 'Reference number could not be read' : reused ? 'Reference number is used by another booking' : 'Reference number is readable and not used elsewhere' },
        { id: 'time', ok: Boolean(paidAt) && new Date(paidAt) < sessionStart(a), label: paidAt && new Date(paidAt) < sessionStart(a) ? 'Paid before the session' : 'Check the payment time against the session' },
      ],
    })
  }
  const reviewed = await ownerReviewed(db, staff)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(now)
  const stats = {
    waiting: items.length, amountCentavos: items.reduce((n, i) => n + (i.proof.amountCentavos || 0), 0),
    confirmedToday: reviewed.filter((r) => r.outcome !== 'sent_back' && r.decidedAt && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(r.decidedAt)) === today).length,
  }
  return { items, reviewed, stats }
}

// Payments the Owner already decided on, newest first. They stay on the list so the Owner can see what happened to them:
// "Sent to therapist" (then Confirmed / Declined once the therapist answers) or "Sent back to guardian".
// A payment the guardian re-sent is pending again, so it is shown in the main list instead, not here.
export async function ownerReviewed(db, staff = null, limit = 30) {
  const rows = await db.collection('appointments').find({
    'payment.status': { $in: ['verified', 'rejected'] }, payment_state: { $ne: 'pending_verification' }, is_archived: { $ne: true },
    ...(staff ? { employee_id: { $in: staff } } : {}),
  }).sort({ updated_at: -1 }).limit(Math.max(limit, 40)).toArray()
  const reviewerIds = rows.map((a) => a.payment?.verifiedBy).filter(Boolean)
  const reviewers = reviewerIds.length ? await db.collection('users').find({ _id: { $in: reviewerIds } }, { projection: { name: 1, email: 1 } }).toArray() : []
  const reviewerName = new Map(reviewers.map((u) => [String(u._id), u.name || u.email]))
  const out = []
  for (const a of rows) {
    const sentBack = a.payment?.status === 'rejected'
    const stage = stageOf(a)
    const attempt = await latestAttempt(db, a._id).catch(() => null)
    const decidedAt = (sentBack ? a.payment?.rejectedAt : a.payment?.verifiedAt) || a.updated_at || null
    const outcome = sentBack ? 'sent_back'
      : stage === 'confirmed' || stage === 'completed' ? 'confirmed'
        : stage === 'declined' || stage === 'cancelled' ? 'declined'
          : 'sent'
    out.push({
      id: String(a._id), patientName: a.patient_name || 'Patient', guardianName: a.guardian_name || '', avatar: a.patient_photo_url || null, service: a.session_type ? `${a.session_type} Therapy` : a.therapist_role || 'Therapy session',
      therapistName: a.therapist_name || '', date: a.session_date, start: a.start_time, end: a.end_time, requestedAt: a.created_at, outcome, decidedAt, verifiedByRole: a.payment?.verifiedByRole || null,
      reviewedBy: sentBack ? (attempt?.rejected_by || null) : (reviewerName.get(String(a.payment?.verifiedBy)) || null),
      rejectedReason: sentBack ? (a.payment?.rejectedMessage || attempt?.rejected_reason || null) : null,
      method: a.payment?.method || null, methodLabel: METHOD[a.payment?.method] || 'QR', amountCentavos: a.payment?.amountCentavos ?? null, paidAt: a.payment?.paidAt || null,
      referenceNo: attempt?.reference_display || a.payment?.referenceNo || null,
      receiptUrl: attempt?.receipt_id ? `/api/payments/${attempt._id}/receipt` : null, attemptId: attempt ? String(attempt._id) : null,
    })
  }
  return out.sort((x, y) => new Date(y.decidedAt || 0) - new Date(x.decidedAt || 0)).slice(0, limit)
}

// opts: { as: 'secretary' | 'owner', receivedCentavos } from assertMayVerify and the screen. The amount typed by the secretary is
// compared here in whole centavos; the screen's green box is only a hint.
export async function ownerVerify(db, user, appointmentId, now = new Date(), opts = {}) {
  const a = await appointmentById(db, appointmentId)
  if (a.payment?.status === 'verified') return { already: true, stage: stageOf(a) }
  if (stageOf(a) !== 'awaiting_payment_check') throw new ReviewError(409, 'ALREADY_DECIDED', 'This payment is no longer waiting for your check.')
  const taken = await db.collection('appointments').findOne(activeSlotFilter(a.employee_id, a.session_date, a.start_time, now, a._id), { projection: { _id: 1 } })
  const therapist = a.employee_id ? await db.collection('employees').findOne({ _id: a.employee_id }) : null
  const day = a.employee_id ? await db.collection('therapist_availability').findOne({ therapist: a.employee_id, date: dateKeyOf(a.session_date), is_archived: { $ne: true } }) : null
  if (taken || !therapist || therapist.is_archived || day?.status === 'skipped') throw new ReviewError(409, 'SLOT_TAKEN', 'This time is no longer available. The request stays here so you can contact the guardian.')

  const attempt = await latestAttempt(db, a._id)
  if (!attempt || !['pending_verification', 'succeeded'].includes(attempt.status)) throw new ReviewError(409, 'PROOF_NOT_SUBMITTED', 'There is no payment proof to check.')
  // Never trust the Owner's screen: the amount and the reference are checked again here.
  const paid = centavos(attempt)
  if (paid < ONLINE_AMOUNT_CENTAVOS) throw new ReviewError(409, 'AMOUNT_MISMATCH', `The amount sent is below the fee (${pesoFromCentavos(ONLINE_AMOUNT_CENTAVOS)}). Send the payment back to the guardian.`)
  const typed = opts.receivedCentavos
  if (opts.as === 'secretary' && !Number.isInteger(typed)) throw new ReviewError(422, 'AMOUNT_REQUIRED', 'Type the amount shown on the receipt.')
  if (typed !== undefined && typed !== null && typed !== ONLINE_AMOUNT_CENTAVOS) throw new ReviewError(409, 'AMOUNT_MISMATCH', `The amount on the receipt (${pesoFromCentavos(typed)}) does not match the session price (${pesoFromCentavos(ONLINE_AMOUNT_CENTAVOS)}). Reject the payment instead.`)
  const refCheck = validateReference(attempt.reference_digits || attempt.provider_ref, attempt.method)
  if (refCheck.digits && await db.collection('payment_attempts').findOne({ reference_digits: refCheck.digits, method: attempt.method, _id: { $ne: attempt._id }, status: { $in: ['pending_verification', 'succeeded'] } }, { projection: { _id: 1 } })) {
    throw new ReviewError(409, 'REFERENCE_REUSED', 'This reference number was already used by another booking. Send the payment back to the guardian.')
  }
  if (attempt.status === 'pending_verification') {
    // Records the payment and releases the card/QR hold. It does NOT confirm the appointment: the therapist still accepts.
    const out = await reviewQr(db, attempt._id, true, { by: user.email, notify: false })
    if (!out.ok) throw new ReviewError(409, 'ALREADY_DECIDED', out.error)
  }
  const after = await db.collection('appointments').findOne({ _id: a._id })
  if (after.payment_state !== 'paid') throw new ReviewError(409, 'SLOT_TAKEN', 'This time was taken before the payment could be confirmed.')

  const claim = await db.collection('appointments').updateOne({ _id: a._id, 'payment.status': { $ne: 'verified' } }, { $set: {
    'payment.status': 'verified', 'payment.method': attempt.method, ...(attempt.reference_digits ? { 'payment.referenceNo': attempt.reference_digits } : {}),
    'payment.amountCentavos': centavos(attempt), ...(attempt.proof_submitted_at ? { 'payment.paidAt': attempt.proof_submitted_at } : {}),
    'payment.verifiedBy': user._id, 'payment.verifiedAt': now, 'payment.verifiedByRole': opts.as || 'owner', 'payment.verifiedByName': personName(user),
    ...(Number.isInteger(typed) ? { 'payment.receivedCentavos': typed } : {}),
    therapist_response: { status: 'pending', requested_at: now }, therapist_response_due_at: new Date(now.getTime() + RESPONSE_HOURS * HOUR), review_state: null, updated_at: now,
  } })
  if (!claim.modifiedCount) return { already: true, stage: 'awaiting_therapist' }
  await paymentAudit(db, attempt, opts.as === 'secretary' ? 'verified_by_secretary' : 'verified_by_owner', user.email)
  const service = after.session_type ? `${after.session_type} Therapy` : after.therapist_role || 'Therapy session'
  await notifyTherapist(db, after, { title: `New booking request · ${after.patient_name || 'A patient'}`, body: `${sessionWhen(after)} · ${service}. Payment confirmed by ${personName(user)}. Accept or decline.`, link: `/therapist/appointments?request=${after._id}` })
  // Also email the therapist (best effort: a failed email never undoes the verified payment; it is recorded in appointment_emails).
  if (therapist?.email) {
    try {
      const email = buildTherapistRequestEmail({
        therapistName: therapist.first_name, patient: after.patient_name,
        dateShort: after.session_date ? new Date(after.session_date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '',
        dateLong: after.session_date ? new Date(after.session_date).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '',
        timeLabel: after.time_slot_label || '', sessionType: service, clinic: '', branch: (await branchOfAppointment(db, after))?.branch_name || '',
        confirmedBy: personName(user), amount: pesoFromCentavos(centavos(attempt)), appointmentId: String(after._id),
      })
      await sendTracked(db, { appointmentId: after._id, type: 'therapist_request', to: therapist.email, toName: therapist.first_name || undefined, email })
    } catch (err) { console.error('therapist request email failed (payment stays verified):', err.message) }
  }
  return { already: false, stage: 'awaiting_therapist', appointment: after }
}

export async function ownerReject(db, user, appointmentId, input, now = new Date(), opts = {}) {
  const v = validateOwnerReject(input)
  if (!v.ok) throw new ReviewError(422, v.code, v.error)
  const a = await appointmentById(db, appointmentId)
  if (a.payment?.status === 'rejected') return { already: true, stage: 'payment_rejected' }
  if (stageOf(a) !== 'awaiting_payment_check') throw new ReviewError(409, 'ALREADY_DECIDED', 'This payment is no longer waiting for your check.')
  const attempt = await latestAttempt(db, a._id)
  if (!attempt) throw new ReviewError(409, 'PROOF_NOT_SUBMITTED', 'There is no payment proof to check.')
  const message = v.message || OWNER_REJECT_REASONS.find((r) => r.code === v.reason).message(pesoFromCentavos(ONLINE_AMOUNT_CENTAVOS))
  const claim = await db.collection('payment_attempts').updateOne({ _id: attempt._id, status: 'pending_verification' }, { $set: {
    status: 'rejected', reject_reason: v.reason, rejected_reason: message, rejected_at: now, rejected_by: user.email, failure_code: 'verification_rejected', updated_at: now,
  } })
  if (!claim.matchedCount) throw new ReviewError(409, 'ALREADY_DECIDED', 'This payment was already decided.')
  const until = new Date(now.getTime() + REJECT_HOLD_HOURS * 3600 * 1000)
  await db.collection('appointments').updateOne({ _id: a._id }, { $set: {
    payment_state: 'awaiting_payment', review_state: 'needs_proof', hold_expires_at: until,
    'payment.status': 'rejected', 'payment.rejectedReason': v.reason, 'payment.rejectedMessage': message, 'payment.rejectedAt': now, 'payment.rejectedByRole': opts.as || 'owner', 'payment.slotHoldUntil': until, updated_at: now,
  } })
  if (a.employee_id) await extendSlotLock(db, slotKey(a.employee_id, a.session_date, a.start_time), a._id, until.getTime() - now.getTime(), now)
  await paymentAudit(db, attempt, opts.as === 'secretary' ? 'rejected_by_secretary' : 'rejected_by_owner', user.email, { reason: v.reason })
  const after = await db.collection('appointments').findOne({ _id: a._id })
  await notifyPatient(db, 'rejected', after, { reason: message }).catch((e) => console.error('guardian notice failed:', e.message))
  return { already: false, stage: 'payment_rejected', appointment: after }
}

/* ───────── Guardian ───────── */
const owns = (a, user) => String(a.booked_by || '') === String(user._id) || (a.contact_email && user.email && a.contact_email.toLowerCase() === user.email.toLowerCase())
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function guardianBookings(db, user, now = new Date()) {
  await releaseDue(db, now)
  const mine = [{ booked_by: user._id }, ...(user.email ? [{ contact_email: { $regex: `^${escapeRe(user.email)}$`, $options: 'i' } }] : [])]
  const rows = await db.collection('appointments').find({ $or: mine, is_archived: { $ne: true }, session_date: { $gte: new Date(now.getTime() - 14 * 86400000) } }).sort({ session_date: 1 }).limit(30).toArray()
  const items = []
  const clinics = new Map() // employee id -> clinic (same details as Patient Home and the emails)
  for (const a of rows) {
    const stage = stageOf(a)
    // Unfinished checkouts and silent expiries are not listed; a booking cancelled because of a payment is, so the guardian knows.
    if (stage === 'awaiting_payment' || (stage === 'cancelled' && !a.payment?.status)) continue
    const attempt = stage === 'payment_rejected' ? await latestAttempt(db, a._id) : null
    const ek = String(a.employee_id || '')
    if (ek && !clinics.has(ek)) clinics.set(ek, await clinicForEmployee(db, a.employee_id).catch(() => null))
    const c = clinics.get(ek)
    items.push({
      id: String(a._id), patientName: a.patient_name, therapistName: a.therapist_name, date: a.session_date, start: a.start_time, end: a.end_time,
      stage, label: GUARDIAN_LABELS[stage],
      timeline: { sentAt: a.created_at || null, checkedAt: a.payment?.verifiedAt || null, checkedAmountCentavos: a.payment?.amountCentavos ?? null, acceptedAt: a.accepted_at || null, therapistFirst: String(a.therapist_name || 'Your therapist').split(' ')[0] },
      ...(c ? { clinic: { name: c.name, address: c.addressText, mapsUrl: c.mapsUrl } } : {}),
      ...(stage === 'payment_rejected' ? {
        message: a.payment?.rejectedMessage || attempt?.rejected_reason || 'Please send your payment proof again.', holdUntil: a.payment?.slotHoldUntil || a.hold_expires_at || null,
        method: attempt?.method || 'gcash',
      } : {}),
      ...(stage === 'cancelled' && a.cancelled_reason ? { message: a.cancelled_reason } : {}),
    })
  }
  return { items }
}

export async function guardianResubmit(db, user, appointmentId, { reference, file, key }, now = new Date()) {
  const a = await appointmentById(db, appointmentId)
  if (!owns(a, user)) throw new ReviewError(403, 'NOT_ALLOWED', 'This booking is not yours.')
  const attempt = await latestAttempt(db, a._id)
  if (attempt && attempt.proof_key === key && attempt.status === 'pending_verification') return { already: true, stage: 'awaiting_payment_check' }
  if (!attempt || stageOf(a) !== 'payment_rejected') throw new ReviewError(409, 'ALREADY_DECIDED', 'This booking is not waiting for a new receipt.')
  const out = await submitProof(db, attempt, a, { reference, file, key, now }) // same size / type / reference checks as the first upload
  if (!out.replay) await notifyOwners(db, a, { changed: true })
  return { already: Boolean(out.replay), stage: 'awaiting_payment_check' }
}

// The guardian takes back a request whose payment has not been checked yet. If money was sent, the Owner is told.
export async function guardianCancel(db, user, appointmentId, now = new Date()) {
  const a = await appointmentById(db, appointmentId)
  if (!owns(a, user)) throw new ReviewError(403, 'NOT_ALLOWED', 'This booking is not yours.')
  if (a.status === 'Cancelled') return { already: true, stage: 'cancelled' }
  if (stageOf(a) !== 'awaiting_payment_check') throw new ReviewError(409, 'ALREADY_DECIDED', 'This request can no longer be cancelled here. Message your therapist or the clinic.')
  const claim = await db.collection('appointments').updateOne({ _id: a._id, status: 'Pending', payment_state: 'pending_verification' }, { $set: {
    status: 'Cancelled', cancelled_reason: 'Cancelled by the guardian', payment_state: 'cancelled', review_state: null, hold_expires_at: null, updated_at: now,
  } })
  if (!claim.matchedCount) throw new ReviewError(409, 'ALREADY_DECIDED', 'This payment was just checked. Refresh the page.')
  if (a.employee_id) await releaseSlotLock(db, slotKey(a.employee_id, a.session_date, a.start_time), a._id).catch(() => {})
  await markAvailability(db, a, false)
  const attempt = await latestAttempt(db, a._id)
  if (attempt && attempt.status === 'pending_verification') {
    await db.collection('payment_attempts').updateOne({ _id: attempt._id, status: 'pending_verification' }, { $set: { status: 'expired', failure_code: 'payment_not_received', updated_at: now } })
    await paymentAudit(db, attempt, 'cancelled_by_guardian', user.email)
  }
  await notifyOwners(db, a, { title: 'Booking request cancelled', body: `${a.patient_name || 'A patient'}'s request for ${sessionWhen(a)} was cancelled before the payment check. If the payment arrived, please refund it.` }).catch((e) => console.error('owner notice failed:', e.message))
  return { already: false, stage: 'cancelled', appointment: a }
}

/* ───────── Therapist ───────── */
export async function therapistRespond(db, employee, user, appointmentId, { action, reason } = {}, now = new Date()) {
  if (!['accept', 'decline'].includes(action)) throw new ReviewError(422, 'INVALID_ACTION', 'Choose accept or decline.')
  const a = await appointmentById(db, appointmentId)
  if (!employee || String(a.employee_id) !== String(employee._id)) throw new ReviewError(403, 'NOT_YOUR_APPOINTMENT', 'This is not your appointment.')
  const done = action === 'accept' ? 'confirmed' : 'declined'
  if (stageOf(a) === done) return { already: true, stage: done }
  if (stageOf(a) !== 'awaiting_therapist') throw new ReviewError(409, 'NOT_READY', 'This request is not waiting for your answer.')
  const why = String(reason || '').trim().slice(0, 500)
  const out = action === 'accept'
    ? await acceptAppointment(db, a, { by: user.email, now })
    : await declineAppointment(db, a, { reason: 'other', message: why || 'The therapist is not able to take this time.' }, { by: user.email, now })
  await recordTherapistResponse(db, a, user, action, why, now)
  await db.collection('appointments').updateOne({ _id: a._id }, { $set: { 'therapist_response.status': action === 'accept' ? 'accepted' : 'declined', 'therapist_response.responded_at': now, 'therapist_response.note': why || null }, $unset: { therapist_response_due_at: '' } })
  if (action === 'accept') {
    await notifyGuardianInApp(db, a, { title: 'Your appointment is confirmed', body: `${a.therapist_name || 'Your therapist'} accepted ${sessionWhen(a)}.${why ? ` Note: ${why}` : ''}` })
    await notifyBranchVerifier(db, a, { title: `Confirmed by therapist · ${a.patient_name || 'Patient'}`, body: `${a.therapist_name || 'The therapist'} accepted ${sessionWhen(a)}.` })
  } else {
    const refund = a.payment_state === 'paid'
    await notifyGuardianInApp(db, a, { title: 'Your appointment was declined', body: `${a.therapist_name || 'Your therapist'} could not take ${sessionWhen(a)}.${why ? ` Reason: ${why}.` : ''}${refund ? ' The clinic will arrange your refund or a new time.' : ''}` })
    // The refund is a task for the branch (secretary, or Owner when there is none). Nothing is refunded automatically.
    await notifyBranchVerifier(db, a, { title: refund ? `Appointment declined · refund due (${a.patient_name || 'Patient'})` : 'Appointment declined', body: `${a.therapist_name || 'A therapist'} declined ${a.patient_name} (${sessionWhen(a)}).${refund ? ' The payment shows "Refund due" until it is marked refunded.' : ''}` })
  }
  return { already: false, stage: done, warning: out.warning || null, appointment: a }
}

// Tells the branch secretary, or the Owner (and branch Manager) when there is none or the Owner shares the check.
async function notifyBranchVerifier(db, a, tpl) {
  const branch = await branchOfAppointment(db, a)
  const sec = branch?.secretary?.user_id ? await db.collection('users').findOne({ _id: branch.secretary.user_id }, { projection: { email: 1 } }) : null
  if (sec?.email) await db.collection('notifications').insertOne({ recipient_email: sec.email.toLowerCase(), type: 'payment', title: tpl.title, body: tpl.body, link: '/therapist/payments', read: false, created_at: new Date() }).catch((e) => console.error('secretary notice failed:', e.message))
  if (!sec || modeOf(branch) === 'secretary_and_owner') await notifyOwners(db, a, tpl).catch((e) => console.error('owner notice failed:', e.message))
}

/* ───────── 12h / 22h reminders and the 24h timeout (idempotent: every step is claimed with a conditional update) ───────── */
export async function sweepTherapistResponses(db, now = new Date()) {
  const rows = await db.collection('appointments').find({ status: 'Pending', 'therapist_response.status': 'pending', therapist_response_due_at: { $exists: true }, is_archived: { $ne: true } }).limit(200).toArray()
  let done = 0
  for (const a of rows) {
    const due = new Date(a.therapist_response_due_at)
    const hoursLeft = (due.getTime() - now.getTime()) / HOUR
    const claim = async (flag) => (await db.collection('appointments').updateOne({ _id: a._id, [`therapist_response.${flag}`]: { $exists: false } }, { $set: { [`therapist_response.${flag}`]: now } })).modifiedCount > 0
    const therapist = a.employee_id ? await db.collection('employees').findOne({ _id: a.employee_id }, { projection: { email: 1, first_name: 1 } }) : null
    if (hoursLeft <= 0) {
      if (!(await claim('overdue_at'))) continue
      const tpl = { title: `No answer yet · ${a.patient_name || 'Patient'}`, body: `${a.therapist_name || 'The therapist'} has not answered the booking for ${sessionWhen(a)} within 24 hours. You can reassign it to another therapist.` }
      await notifyOwners(db, a, tpl).catch(() => {})
      await notifyBranchVerifier(db, a, tpl).catch(() => {})
      await notifyGuardianInApp(db, a, { title: 'Your booking is still being arranged', body: `We are still arranging your session on ${sessionWhen(a)}. We will tell you as soon as it is confirmed.` })
      done += 1
    } else if (hoursLeft <= RESPONSE_HOURS - 22) {
      if (await claim('reminder_22h')) { await remindTherapist(db, a, therapist, '22 hours'); done += 1 }
    } else if (hoursLeft <= RESPONSE_HOURS - 12) {
      if (await claim('reminder_12h')) { await remindTherapist(db, a, therapist, '12 hours'); done += 1 }
    }
  }
  return done
}
async function remindTherapist(db, a, therapist, after) {
  const title = `Reminder: booking waiting for your answer`
  const body = `${a.patient_name || 'A patient'} booked ${sessionWhen(a)}. It has been waiting ${after}. Please accept or decline within 24 hours.`
  await notifyTherapist(db, a, { title, body })
  if (therapist?.email) await sendEmail({ to: therapist.email, toName: therapist.first_name || undefined, subject: title, html: `<p>${body}</p><p><a href="${(process.env.PUBLIC_APP_URL || 'https://therapypro.app').replace(/\/$/, '')}/therapist/appointments?request=${a._id}">Open the request</a></p>`, plain: body }).catch((e) => console.error('reminder email failed:', e.message))
}

// The Owner (or branch Manager) gives a request nobody answered to another therapist of the same branch. The paid amount and the slot
// move with it: no new payment.
export async function reassignRequest(db, user, appointmentId, employeeId, now = new Date()) {
  const a = await appointmentById(db, appointmentId)
  const branch = await branchOfAppointment(db, a)
  if (!branch || !(user.role === 'Owner' || user.role === 'Super Admin' || (user.role === 'Manager' && String(branch.manager_user_id || '') === String(user._id)))) throw new ReviewError(403, 'FORBIDDEN_BRANCH', 'You cannot reassign this booking.')
  if (stageOf(a) !== 'awaiting_therapist') throw new ReviewError(409, 'NOT_READY', 'This booking is not waiting for a therapist.')
  if (!isId(employeeId)) throw new ReviewError(422, 'INVALID_THERAPIST', 'Choose a therapist.')
  const next = await db.collection('employees').findOne({ _id: new ObjectId(String(employeeId)) })
  if (!next || next.status !== 'active' || String(next.branch_id) !== String(branch._id) || String(next._id) === String(a.employee_id)) throw new ReviewError(422, 'INVALID_THERAPIST', 'Choose another active therapist of this branch.')
  const day = await db.collection('therapist_availability').findOne({ therapist: next._id, date: dateKeyOf(a.session_date), is_archived: { $ne: true } })
  const taken = await db.collection('appointments').findOne(activeSlotFilter(next._id, a.session_date, a.start_time, now, a._id), { projection: { _id: 1 } })
  if (taken || day?.status === 'skipped') throw new ReviewError(409, 'SLOT_TAKEN', `${next.first_name} is not free at that time. Choose another therapist.`)
  if (!(await acquireSlotLock(db, slotKey(next._id, a.session_date, a.start_time), a._id, 90 * 24 * HOUR, now))) throw new ReviewError(409, 'SLOT_TAKEN', `${next.first_name} is not free at that time. Choose another therapist.`)
  const claim = await db.collection('appointments').updateOne({ _id: a._id, employee_id: a.employee_id, status: 'Pending' }, { $set: {
    employee_id: next._id, therapist_name: [next.first_name, next.last_name].filter(Boolean).join(' '), therapist_role: next.position || a.therapist_role,
    therapist_response: { status: 'pending', requested_at: now, reassigned_from: a.employee_id }, therapist_response_due_at: new Date(now.getTime() + RESPONSE_HOURS * HOUR), updated_at: now,
  } })
  if (!claim.matchedCount) { await releaseSlotLock(db, slotKey(next._id, a.session_date, a.start_time), a._id).catch(() => {}); throw new ReviewError(409, 'ALREADY_DECIDED', 'This booking changed. Refresh the page.') }
  if (a.employee_id) await releaseSlotLock(db, slotKey(a.employee_id, a.session_date, a.start_time), a._id).catch(() => {})
  const after = await db.collection('appointments').findOne({ _id: a._id })
  await notifyTherapist(db, after, { title: `New booking request · ${after.patient_name || 'A patient'}`, body: `${sessionWhen(after)}. The Owner gave this booking to you. Payment is already confirmed. Accept or decline.` })
  await notifyGuardianInApp(db, after, { title: 'Your therapist changed', body: `${after.therapist_name} will answer your booking for ${sessionWhen(after)}. Your payment stays valid.` })
  return { already: false, stage: 'awaiting_therapist', appointment: after }
}

/* ───────── sidebar count ───────── */
export async function badgeCount(db, role, employee, staff = null, user = null, now = new Date()) {
  const col = db.collection('appointments')
  if (role === 'Owner' || role === 'Manager') {
    const filter = { status: 'Pending', payment_state: 'pending_verification', is_archived: { $ne: true }, ...(staff ? { employee_id: { $in: staff } } : {}) }
    // A branch with a secretary checks its own payments: the Owner's badge counts only what the Owner may still act on.
    const guarded = await db.collection('branchs').find({ 'secretary.user_id': { $exists: true }, payment_verification: { $ne: 'secretary_and_owner' } }, { projection: { _id: 1 } }).toArray()
    if (!guarded.length) return col.countDocuments(filter)
    const blocked = (await db.collection('employees').find({ branch_id: { $in: guarded.map((b) => b._id) } }, { projection: { _id: 1 } }).toArray()).map((e) => e._id)
    return col.countDocuments({ ...filter, employee_id: { ...(filter.employee_id || {}), $nin: blocked } })
  }
  if (role === 'Therapist' && employee) {
    return col.countDocuments({ employee_id: employee._id, status: 'Pending', is_archived: { $ne: true }, review_state: { $ne: 'needs_proof' }, payment_state: { $nin: ['awaiting_payment', 'pending_verification', 'expired', 'failed', 'cancelled'] } })
  }
  // Patient: real upcoming sessions and open requests (today or later). None booked -> 0, so the badge is hidden.
  if (role === 'Patient' && user) {
    const ids = (await accountRecords(db, user)).map((r) => r._id)
    const today = new Date(Date.UTC(...manilaYmd(now)))
    const rows = await col.find({ $or: [{ patient_id: { $in: ids } }, { booked_by: user._id }], is_archived: { $ne: true }, session_date: { $gte: today } }, { projection: { status: 1, payment_state: 1, payment: 1, review_state: 1, decision: 1, therapistResponse: 1, hold_expires_at: 1, session_date: 1, start_time: 1, is_archived: 1 } }).limit(50).toArray()
    return liveBookings(rows, now).length // the same rule as the Home page's Upcoming card and Getting started (patientBookings.js)
  }
  return 0
}
const manilaYmd = (d) => { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).split('-').map(Number); return [p[0], p[1] - 1, p[2]] }
