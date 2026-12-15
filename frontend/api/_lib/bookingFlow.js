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

/* ───────── Owner ───────── */
export async function assertInBranch(db, appointmentId, staff = []) {
  const a = await appointmentById(db, appointmentId)
  if (!staff.some((id) => String(id) === String(a.employee_id))) throw new ReviewError(403, 'FORBIDDEN_BRANCH', 'This booking belongs to another branch.')
}

export async function ownerQueue(db, now = new Date(), staff = null) {
  await releaseDue(db, now)
  const appts = await db.collection('appointments').find({ status: 'Pending', payment_state: 'pending_verification', is_archived: { $ne: true }, ...(staff ? { employee_id: { $in: staff } } : {}) }).sort({ created_at: -1 }).limit(100).toArray()
  const [employees, branches] = await Promise.all([
    db.collection('employees').find({}, { projection: { branch_id: 1 } }).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1 } }).toArray(),
  ])
  const branchName = new Map(branches.map((b) => [String(b._id), b.branch_name]))
  const branchOf = new Map(employees.map((e) => [String(e._id), branchName.get(String(e.branch_id))]))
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
      branch: branchOf.get(String(a.employee_id)) || 'Main Clinic', date: a.session_date, start: a.start_time, end: a.end_time, requestedAt: a.created_at,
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
  return { items, reviewed: await ownerReviewed(db, staff) }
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
      id: String(a._id), patientName: a.patient_name || 'Patient', avatar: a.patient_photo_url || null, service: a.session_type ? `${a.session_type} Therapy` : a.therapist_role || 'Therapy session',
      therapistName: a.therapist_name || '', date: a.session_date, start: a.start_time, end: a.end_time, requestedAt: a.created_at, outcome, decidedAt,
      reviewedBy: sentBack ? (attempt?.rejected_by || null) : (reviewerName.get(String(a.payment?.verifiedBy)) || null),
      rejectedReason: sentBack ? (a.payment?.rejectedMessage || attempt?.rejected_reason || null) : null,
      method: a.payment?.method || null, methodLabel: METHOD[a.payment?.method] || 'QR', amountCentavos: a.payment?.amountCentavos ?? null, paidAt: a.payment?.paidAt || null,
      referenceNo: attempt?.reference_display || a.payment?.referenceNo || null,
      receiptUrl: attempt?.receipt_id ? `/api/payments/${attempt._id}/receipt` : null, attemptId: attempt ? String(attempt._id) : null,
    })
  }
  return out.sort((x, y) => new Date(y.decidedAt || 0) - new Date(x.decidedAt || 0)).slice(0, limit)
}

export async function ownerVerify(db, user, appointmentId, now = new Date()) {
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
    'payment.verifiedBy': user._id, 'payment.verifiedAt': now, review_state: null, updated_at: now,
  } })
  if (!claim.modifiedCount) return { already: true, stage: 'awaiting_therapist' }
  await paymentAudit(db, attempt, 'verified_by_owner', user.email)
  await notifyTherapist(db, after, { title: 'New appointment request', body: `${after.patient_name || 'A patient'}'s payment is verified. Please accept or decline ${sessionWhen(after)}.` })
  // Also email the therapist (best effort: a failed email never undoes the verified payment; it is recorded in appointment_emails).
  if (therapist?.email) {
    try {
      const email = buildTherapistRequestEmail({
        therapistName: therapist.first_name, patient: after.patient_name,
        dateShort: after.session_date ? new Date(after.session_date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '',
        dateLong: after.session_date ? new Date(after.session_date).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '',
        timeLabel: after.time_slot_label || '', sessionType: after.session_type ? `${after.session_type} Therapy` : after.therapist_role || '', clinic: '',
      })
      await sendTracked(db, { appointmentId: after._id, type: 'therapist_request', to: therapist.email, toName: therapist.first_name || undefined, email })
    } catch (err) { console.error('therapist request email failed (payment stays verified):', err.message) }
  }
  return { already: false, stage: 'awaiting_therapist', appointment: after }
}

export async function ownerReject(db, user, appointmentId, input, now = new Date()) {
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
    'payment.status': 'rejected', 'payment.rejectedReason': v.reason, 'payment.rejectedMessage': message, 'payment.rejectedAt': now, 'payment.slotHoldUntil': until, updated_at: now,
  } })
  if (a.employee_id) await extendSlotLock(db, slotKey(a.employee_id, a.session_date, a.start_time), a._id, until.getTime() - now.getTime(), now)
  await paymentAudit(db, attempt, 'rejected_by_owner', user.email, { reason: v.reason })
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
  if (action === 'accept') {
    await notifyGuardianInApp(db, a, { title: 'Your appointment is confirmed', body: `${a.therapist_name || 'Your therapist'} accepted ${sessionWhen(a)}.` })
  } else {
    const refund = a.payment_state === 'paid'
    await notifyGuardianInApp(db, a, { title: 'Your appointment was declined', body: `${a.therapist_name || 'Your therapist'} could not take ${sessionWhen(a)}.${refund ? ' Your refund is on the way.' : ''}` })
    await notifyOwners(db, a, { title: 'Appointment declined', body: `${a.therapist_name || 'A therapist'} declined ${a.patient_name} (${sessionWhen(a)}).${refund ? ' Payment is marked for refund.' : ''}` })
  }
  return { already: false, stage: done, warning: out.warning || null, appointment: a }
}

/* ───────── sidebar count ───────── */
export async function badgeCount(db, role, employee, staff = null, user = null, now = new Date()) {
  const col = db.collection('appointments')
  if (role === 'Owner' || role === 'Manager') return col.countDocuments({ status: 'Pending', payment_state: 'pending_verification', is_archived: { $ne: true }, ...(staff ? { employee_id: { $in: staff } } : {}) })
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
