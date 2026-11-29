// The "Getting started" checklist for a new patient. Every step is read from existing data; the only thing stored is
// users.onboarding_completed_at, which also makes the +50 XP award happen exactly once.
import { accountRecords, activeRecord } from './patientRecord.js'
import { stageOf } from './bookingFlowRules.js'
import { clinicHasFeature } from './entitlements.js'
import { applyXp } from './paoProgression.js'
import { PaoProfile } from './models/paoProfile.js'

export const ONBOARDING_XP = 50
const BOOKED = ['awaiting_payment_check', 'awaiting_therapist', 'confirmed', 'completed']
const filled = (v) => Boolean(String(v || '').trim())

// Does this appointment count as "booked"? Declined, rejected, unpaid and run-out holds do not.
export function countsAsBooked(a, now = new Date()) {
  const stage = stageOf(a)
  if (!BOOKED.includes(stage)) return false
  return !(stage === 'awaiting_payment_check' && a.hold_expires_at && new Date(a.hold_expires_at) <= now)
}

export function stepsFrom({ user, appointments, finishedGames, gamesEnabled = true }, now = new Date()) {
  return [
    { key: 'book', label: 'Book your first session', done: appointments.some((a) => countsAsBooked(a, now)) },
    // A clinic whose plan has no games cannot ask for one, so the step is left out.
    ...(gamesEnabled ? [{ key: 'game', label: 'Play your first game', done: finishedGames > 0 }] : []),
    { key: 'profile', label: 'Complete your profile', done: filled(user.phone) && filled(user.about) },
  ]
}

export async function onboardingFor(db, user, { now = new Date(), records = null } = {}) {
  const rows = records || await accountRecords(db, user)
  const ids = rows.map((r) => r._id)
  const [appointments, finishedGames, gamesEnabled] = await Promise.all([
    db.collection('appointments').find({ $or: [{ patient_id: { $in: ids } }, { booked_by: user._id }], is_archived: { $ne: true } }, { projection: { status: 1, payment_state: 1, payment: 1, review_state: 1, therapistResponse: 1, decision: 1, hold_expires_at: 1 } }).toArray(),
    ids.length ? db.collection('game_sessions').countDocuments({ patient_id: { $in: ids }, status: 'completed' }) : 0,
    clinicHasFeature(db, 'gamified_exercises').catch(() => true),
  ])
  const steps = stepsFrom({ user, appointments, finishedGames, gamesEnabled }, now)
  const done = steps.filter((s) => s.done).length
  // Finished once, or already a patient with past sessions: the checklist is never shown (again).
  const show = !user.onboarding_completed_at && !appointments.some((a) => a.status === 'Completed')
  return { show, done, steps }
}

export async function completeOnboarding(db, user, now = new Date()) {
  if (user.onboarding_completed_at) return { already: true, awarded: 0 }
  const records = await accountRecords(db, user)
  const state = await onboardingFor(db, user, { now, records }) // checked here; the browser's word is never taken
  if (!state.show) throw Object.assign(new Error('The getting started checklist does not apply to this account.'), { status: 409, code: 'NOT_APPLICABLE' })
  if (state.done < state.steps.length) throw Object.assign(new Error('Finish every step first.'), { status: 409, code: 'STEPS_INCOMPLETE' })
  const record = await activeRecord(db, user, records)
  if (!record) throw Object.assign(new Error('There is no patient record linked to your account yet.'), { status: 409, code: 'NO_PATIENT_RECORD' })
  // Only one request can set the flag, so only one can award the XP.
  const claim = await db.collection('users').updateOne({ _id: user._id, onboarding_completed_at: { $exists: false } }, { $set: { onboarding_completed_at: now, updated_at: now } })
  if (!claim.modifiedCount) return { already: true, awarded: 0 }
  try {
    const profile = await PaoProfile.findOneAndUpdate({ patient_id: record._id }, { $setOnInsert: { patient_id: record._id } }, { new: true, upsert: true })
    const { level, xp } = applyXp(profile.level, profile.xp, ONBOARDING_XP)
    profile.level = level
    profile.xp = xp
    profile.total_xp = (profile.total_xp || 0) + ONBOARDING_XP
    await profile.save()
  } catch (err) {
    await db.collection('users').updateOne({ _id: user._id }, { $unset: { onboarding_completed_at: '' } }) // try again later
    throw err
  }
  return { already: false, awarded: ONBOARDING_XP }
}
