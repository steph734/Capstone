// Everything on the Patient's Home page, from one request. Read only.
// The patient record is chosen from the session (patientRecord.js); every query below is limited to it.
import { accountRecords, activeRecord } from './patientRecord.js'
import { onboardingFor } from './patientOnboarding.js'
import { assignedTherapist, therapyKey, startsAt } from './profileClinical.js'
import { manilaDay } from './ownerDashboard.js'
import { liveBookings } from './patientBookings.js'
import { stageOf } from './bookingFlowRules.js'
import { listClinicServices } from './clinicServices.js'
import { decryptField } from './soapCrypto.js'
import { activeHomePlan, homeSecondsToday, homeWindow, weekProgress, weekStart } from './homePractice.js'
import { audit, viewedRecently } from './noteAccess.js'
import { clinicOf } from './clinicAddress.js'
import { CLINIC_ID } from './entitlements.js'

const DAY_MS = 86400000
export const THERAPY_NAMES = { occupational: 'Occupational Therapy', speech: 'Speech Therapy', physical: 'Physical Therapy', cognitive: 'Cognitive Therapy', behavioral: 'Behavioral Therapy' }
export const xpForNext = (level) => 100 + (Math.max(1, level) - 1) * 50 // the same rule as My Progress
const dateKey = (d) => new Date(d).toISOString().slice(0, 10)
export const daysBetween = (fromKey, toKey) => Math.round((new Date(`${toKey}T00:00:00Z`) - new Date(`${fromKey}T00:00:00Z`)) / DAY_MS)
export const firstName = (name) => String(name || '').replace(/^\s*dr\.?\s+/i, '').replace(/\(.*?\)/g, ' ').trim().split(/\s+/)[0] || 'there'
export function greetingFor(now = new Date()) {
  const hour = new Date(now.getTime() + 8 * 3600000).getUTCHours()
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
}
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// What the therapist sent home: the active home practice plan, else open exercise assignments. Patients cannot create either.
async function homeTherapy(db, patient, plan) {
  if (plan?.games?.length) {
    const games = await db.collection('games').find({ _id: { $in: plan.games.map((g) => g.game_id) }, status: { $ne: 'draft' } }, { projection: { name: 1 } }).toArray()
    const days = (plan.days || []).length === 7 ? 'Every day' : [...(plan.days || [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEK[d]).join(', ')
    return [...plan.games].sort((a, b) => a.order - b.order).map((g) => games.find((x) => String(x._id) === String(g.game_id))).filter(Boolean).map((g) => ({ name: g.name, due: days, game: g.name }))
  }
  const open = await db.collection('exercise_assignments').find({ patient_id: patient._id, status: 'Assigned', is_archived: { $ne: true } }).sort({ due_date: 1 }).limit(5).toArray()
  return open.map((e) => ({ name: e.exercise_name, due: e.due_date ? `Due ${new Date(`${e.due_date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}` : '', game: e.exercise_name }))
}

// The therapy plan tiles: only an ACTIVE plan counts (an assignment's therapy types, or a running home practice plan).
export async function activeTherapyKeys(db, patient, plan) {
  const links = await db.collection('patient_assign').find({ patient_id: patient._id, status: 'active' }).toArray()
  const keys = links.flatMap((l) => l.therapy_types || []).map(therapyKey).filter(Boolean)
  if (keys.length) return [...new Set(keys)]
  const by = plan?.therapist_id ? await db.collection('employees').findOne({ _id: plan.therapist_id }, { projection: { position: 1, specialty: 1 } }) : null
  const key = therapyKey(by?.position) || therapyKey(by?.specialty)
  return key ? [key] : []
}

// Consecutive days with a finished game, ending today (or yesterday when nothing is played yet today).
export function streakOf(dates, now = new Date()) {
  const played = new Set(dates.map((d) => manilaDay(d)))
  let n = 0
  for (let i = 0; i < 400; i += 1) {
    if (played.has(manilaDay(new Date(now.getTime() - i * DAY_MS)))) n += 1
    else if (i > 0) break
  }
  return n
}

// Upcoming appointments that may be shown. This is the SAME rule as Getting started step 1 and the sidebar badge
// (patientBookings.js): any booking that is not cancelled, declined or expired, whatever stage its payment is in.
export const upcomingOf = (rows, now = new Date()) => liveBookings(rows, now)

async function appointmentCard(db, list, now) {
  if (!list.length) return null
  const { a, stage } = list[0]
  // The therapist is the appointment's therapist (never the patient).
  const e = a.employee_id ? await db.collection('employees').findOne({ _id: a.employee_id }, { projection: { first_name: 1, last_name: 1, position: 1, specialty: 1, branch_id: 1 } }) : null
  const branch = e?.branch_id ? await db.collection('branchs').findOne({ _id: e.branch_id }) : null
  const key = therapyKey(a.session_type) || therapyKey(e?.position) || therapyKey(e?.specialty)
  const verified = a.payment?.status === 'verified' || a.payment_state === 'paid'
  let receipt = null
  if (stage === 'confirmed' && verified) {
    const paid = await db.collection('payments').findOne({ appointment_id: a._id, payment_ref: { $type: 'string' } }, { projection: { payment_ref: 1 } })
    receipt = paid?.payment_ref || a.payment?.referenceNo || null
  }
  const date = dateKey(a.session_date)
  return {
    id: String(a._id), stage, service: THERAPY_NAMES[key] || 'Therapy session',
    therapist: [e?.first_name, e?.last_name].filter(Boolean).join(' ') || a.therapist_name || null, therapistId: e ? String(e._id) : null,
    therapistRole: e?.position || e?.specialty || a.therapist_role || null,
    branch: branch?.branch_name || null, clinic: clinicOf(branch), mode: a.session_mode || null, date, start: a.start_time || '', end: a.end_time || '',
    inDays: daysBetween(manilaDay(now), date),
    holdUntil: stage === 'awaiting_payment_check' || stage === 'payment_rejected' ? a.payment?.slotHoldUntil || a.hold_expires_at || null : null,
    reason: stage === 'payment_rejected' ? a.payment?.rejectedMessage || null : null,
    method: a.payment?.method || String(a.payment_method || 'gcash').toLowerCase().replace('maya qr', 'paymaya').replace('gcash qr', 'gcash').replace('gotyme qr', 'gotyme'),
    verified, receipt, more: list.length - 1,
  }
}

async function therapistNotes(db, user, patient, plan, planProgress, ip) {
  const shares = await db.collection('note_shares').find({ patient_id: patient._id, revoked_at: null }).sort({ shared_at: -1 }).limit(12).toArray()
  if (!shares.length) return []
  // Only signed, un-voided notes that the therapist actively shared; private and draft notes never appear.
  const notes = await db.collection('therapy_notes').find({ _id: { $in: shares.map((s) => s.note_id) }, patient_id: patient._id, status: 'signed', voided: { $ne: true }, is_archived: { $ne: true } }).toArray()
  const out = []
  for (const s of shares) {
    const n = notes.find((x) => String(x._id) === String(s.note_id))
    if (!n || out.length >= 2) continue
    const id = String(n._id)
    const first = (s.sections || []).map((f) => decryptField(n[f], id, f)).find(Boolean)
    const preview = String(s.summary || first || '').replace(/\s+/g, ' ').trim()
    const homework = plan && n.appointment_id && String(plan.appointment_id) === String(n.appointment_id) && planProgress?.goal ? planProgress : null
    if (!(await viewedRecently(db, user._id, n._id))) await audit(db, { user, action: 'view', patientId: patient._id, noteId: n._id, ip })
    out.push({
      id, title: n.title || (s.domain ? `${s.domain} session note` : 'Session note'), preview: preview.length > 140 ? `${preview.slice(0, 137)}...` : preview,
      therapist: n.employee_name || 'Your therapist', sharedAt: s.shared_at || n.signed_at || n.created_at, homework: homework ? { done: homework.done, goal: homework.goal } : null,
    })
  }
  return out
}

export function clinicHoursToday(hours, now = new Date()) {
  if (!hours) return null
  const local = new Date(now.getTime() + 8 * 3600000)
  const day = hours[['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][local.getUTCDay()]]
  if (!day) return null
  const time = local.toISOString().slice(11, 16)
  const t = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
  if (!day.open) return 'Closed today'
  if (time < day.from) return `Closed now, opens at ${t(day.from)}`
  return time < day.to ? `Open now, until ${t(day.to)}` : 'Closed now'
}

export async function buildPatientHome(db, user, { now = new Date(), ip = null } = {}) {
  const records = await accountRecords(db, user)
  const patient = await activeRecord(db, user, records)
  const onboarding = await onboardingFor(db, user, { now, records })
  const unread = await db.collection('notifications').countDocuments({ recipient_email: String(user.email || '').toLowerCase(), read: false })
  const [clinicDoc, services] = await Promise.all([
    db.collection('clinic_settings').findOne({ _id: CLINIC_ID }, { projection: { clinic_name: 1 } }),
    listClinicServices(db).catch((e) => { console.error('clinic services:', e.message); return [] }),
  ])
  // ONE list of bookings feeds the Upcoming card, Getting started step 1 and the sidebar badge (patientBookings.js).
  const ids = records.map((r) => r._id)
  const bookingRows = await db.collection('appointments').find({ $or: [{ patient_id: { $in: ids } }, { booked_by: user._id }], is_archived: { $ne: true }, session_date: { $gte: new Date(now.getTime() - 2 * DAY_MS) } }).toArray()
  const upcoming = upcomingOf(bookingRows, now)
  const appointment = await appointmentCard(db, upcoming, now)
  const base = { greeting: greetingFor(now), firstName: firstName(user.full_name), date: manilaDay(now), unread, onboarding, services }
  // A brand new patient has no record yet: Level 1 with 0 XP, and every box is empty.
  if (!patient) return { ...base, hasRecord: false, clinicName: clinicDoc?.clinic_name || null, branch: null, level: { level: 1, xp: 0, max: xpForNext(1), toNext: xpForNext(1) }, stats: null, appointment, notes: [], practice: null, therapyPlan: [], therapistName: null, homeTherapy: [] }

  const [therapist, pao, plays] = await Promise.all([
    assignedTherapist(db, patient),
    db.collection('pao_profiles').findOne({ patient_id: patient._id }, { projection: { level: 1, xp: 1 } }),
    db.collection('game_sessions').find({ patient_id: patient._id, status: 'completed', completed_at: { $gte: new Date(now.getTime() - 400 * DAY_MS) } }, { projection: { completed_at: 1 } }).toArray(),
  ])

  // Home practice the therapist set: the only goal and homework progress the app stores.
  const plan = await activeHomePlan(patient._id)
  let weekly = null
  let practice = null
  if (plan?.games?.length) {
    const progress = await weekProgress(db, patient._id, plan, now)
    const goal = plan.games.length * plan.goal_per_game_per_week
    const done = plan.games.reduce((n, g) => n + Math.min(progress.get(String(g.game_id))?.playsThisWeek || 0, plan.goal_per_game_per_week), 0)
    if (goal) weekly = { done, goal, percent: Math.round((done / goal) * 100) }
    const next = [...plan.games].sort((a, b) => a.order - b.order).find((g) => (progress.get(String(g.game_id))?.playsThisWeek || 0) < plan.goal_per_game_per_week)
    const game = next ? await db.collection('games').findOne({ _id: next.game_id }, { projection: { name: 1, difficulty: 1, points_per_play: 1, status: 1 } }) : null
    if (game && game.status !== 'draft') {
      const open = homeWindow(plan, await homeSecondsToday(db, patient._id, plan._id, now), now)
      practice = { name: game.name, difficulty: game.difficulty || null, xp: Number(game.points_per_play) || 50, open: Boolean(open.open), minutes: plan.daily_limit_minutes }
    }
  }

  // The patient's branch: their therapist's, else the one of their next or latest appointment's therapist.
  let seenBy = upcoming[0]?.a.employee_id || null
  if (!therapist?.branchId && !seenBy) seenBy = (await db.collection('appointments').find({ patient_id: patient._id, employee_id: { $ne: null }, is_archived: { $ne: true } }, { projection: { employee_id: 1 } }).sort({ session_date: -1 }).limit(1).toArray())[0]?.employee_id
  const branchId = therapist?.branchId || (seenBy ? (await db.collection('employees').findOne({ _id: seenBy }, { projection: { branch_id: 1 } }))?.branch_id : null)
  const b = branchId ? await db.collection('branchs').findOne({ _id: branchId }) : null
  const level = pao?.level || 1
  const xp = pao?.xp || 0
  const max = xpForNext(level)
  const monday = weekStart(now)
  return {
    ...base,
    hasRecord: true,
    level: { level, xp, max, toNext: Math.max(0, max - xp) },
    stats: { weekly, gamesThisWeek: plays.filter((p) => p.completed_at >= monday).length, streak: streakOf(plays.map((p) => p.completed_at), now), playedToday: plays.some((p) => manilaDay(p.completed_at) === manilaDay(now)) },
    appointment,
    clinicName: b?.branch_name || clinicDoc?.clinic_name || null,
    weekSessions: upcoming.filter((u) => u.stage === 'confirmed' && daysBetween(manilaDay(now), dateKey(u.a.session_date)) < 7).length,
    nextConfirmed: upcoming.find((u) => u.stage === 'confirmed') ? dateKey(upcoming.find((u) => u.stage === 'confirmed').a.session_date) : null,
    notes: await therapistNotes(db, user, patient, plan, weekly, ip),
    practice,
    // Same clinic details as appointment details and the confirmation emails (clinicAddress.js). Hours only if the branch has them.
    branch: b ? { ...clinicOf(b), address: clinicOf(b).addressText, hours: clinicHoursToday(b.hours, now) } : null,
    therapyPlan: await activeTherapyKeys(db, patient, plan),
    therapistName: therapist?.name || appointment?.therapist || null,
    // null = could not be built: the card shows 'We could not load this' with Retry instead of failing the whole page.
    homeTherapy: await homeTherapy(db, patient, plan).catch((e) => { console.error('home therapy:', e.message); return null }),
  }
}

/* ───────── calendar file ───────── */
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
const icsTime = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
export function icsFor(card, { id, address = '', now = new Date() } = {}) {
  const start = startsAt({ session_date: `${card.date}T00:00:00Z`, start_time: card.start })
  const end = card.end ? startsAt({ session_date: `${card.date}T00:00:00Z`, start_time: card.end }) : new Date(start.getTime() + 3600000)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TherapyPro//Appointments//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${id}@therapypro`, `DTSTAMP:${icsTime(now)}`, `DTSTART:${icsTime(start)}`, `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(`${card.service}${card.therapist ? ` with ${card.therapist}` : ''}`)}`,
    `LOCATION:${icsText([card.branch, address].filter(Boolean).join(', '))}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
}

export async function appointmentIcs(db, user, appointmentId, now = new Date()) {
  const patient = await activeRecord(db, user)
  const a = appointmentId ? await db.collection('appointments').findOne({ _id: appointmentId }) : null
  if (!a || !patient || String(a.patient_id) !== String(patient._id)) throw Object.assign(new Error('This appointment is not yours.'), { status: 403, code: 'FORBIDDEN' })
  if (stageOf(a) !== 'confirmed' || a.is_archived) throw Object.assign(new Error('Only a confirmed appointment can be added to a calendar.'), { status: 409, code: 'NOT_CONFIRMED' })
  const e = a.employee_id ? await db.collection('employees').findOne({ _id: a.employee_id }) : null
  const b = e?.branch_id ? await db.collection('branchs').findOne({ _id: e.branch_id }) : null
  const card = { date: dateKey(a.session_date), start: a.start_time, end: a.end_time, service: THERAPY_NAMES[therapyKey(a.session_type) || therapyKey(e?.position)] || 'Therapy session', therapist: [e?.first_name, e?.last_name].filter(Boolean).join(' ') || a.therapist_name, branch: b?.branch_name }
  return icsFor(card, { id: String(a._id), address: clinicOf(b)?.addressText || b?.address, now })
}
