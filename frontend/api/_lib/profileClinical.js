// The Therapist and Patient parts of "My Profile" (the shared parts are in profile.js).
//
// Therapist  `employees` (found by user_id, then email):
//              specialization -> specialty, license number -> prc_number (read only), years -> experience,
//              bio -> bio, weekly hours -> availability, branch -> branch_id (read only), photo -> profile_picture.url
// Patient    the active `patients` record (patientRecord.js):
//              date of birth -> birthdate, school -> school, diagnosis -> condition (read only), guardian -> guardian_* (read only),
//              assigned therapist -> patient_assign (active), photo -> profile_photo.url
//            About me, phone and photo -> users.about / users.phone / users.profile_photo_url
import { sendEmail } from './brevo.js'
import { accountRecords, activeRecord, isSelf, recordName } from './patientRecord.js'
import { manilaDay, dayStart } from './ownerDashboard.js'
import { ageOn } from './profileRules.js'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const lower = (v) => String(v || '').trim().toLowerCase()
const DAY_MS = 86400000

export async function employeeOf(db, user) {
  return (await db.collection('employees').findOne({ user_id: user._id })) || db.collection('employees').findOne({ email: lower(user.email) })
}
const phoneOf = (p) => (p?.number ? `${p.country_code || '+63'}${p.number}` : '')
// "+63 917 123 4567" / "09171234567" -> { country_code: '+63', number: '9171234567' }
export const splitPhone = (v) => ({ country_code: '+63', number: String(v).replace(/[\s-]/g, '').replace(/^(\+63|0)/, '') })

// Splits a full name for records that keep first and last apart, keeping a known multi-word last name ("Dela Cruz").
export function splitName(full, currentLast = '') {
  const clean = String(full).replace(/^\s*dr\.?\s+/i, '').replace(/\s+/g, ' ').trim()
  const last = String(currentLast || '').trim()
  if (last && clean.toLowerCase().endsWith(` ${last.toLowerCase()}`)) return { first_name: clean.slice(0, -last.length).trim(), last_name: clean.slice(-last.length) }
  const parts = clean.split(' ')
  return parts.length > 1 ? { first_name: parts.slice(0, -1).join(' '), last_name: parts.at(-1) } : { first_name: clean }
}

export async function ownRecordIds(db, user) {
  if (user.role === 'Therapist') {
    const e = await employeeOf(db, user)
    return { employee: e ? String(e._id) : '', branch: e?.branch_id ? String(e.branch_id) : '' }
  }
  if (user.role === 'Patient') {
    const p = await activeRecord(db, user)
    return { patient: p ? String(p._id) : '' }
  }
  return {}
}

/* ───────── Therapist ───────── */
export async function therapistView(db, user, out, old, now) {
  const e = await employeeOf(db, user)
  const branch = e?.branch_id ? await db.collection('branchs').findOne({ _id: e.branch_id }, { projection: { branch_name: 1 } }) : null
  out.photoUrl = out.photoUrl || e?.profile_picture?.url || null
  out.phone = user.phone ?? phoneOf(e?.phone) ?? ''
  out.therapist = e ? {
    position: e.position || '', specialization: e.specialty || '', license: e.prc_number || '', years: Number.isFinite(e.experience) ? e.experience : null,
    bio: e.bio ?? old.bio ?? '', branch: branch?.branch_name || null, availability: e.availability || [],
  } : null
  let patients = 0
  let sessions = 0
  if (e) {
    const assigned = await db.collection('patient_assign').distinct('patient_id', { employee_id: e._id, status: 'active' })
    patients = assigned.length ? await db.collection('patients').countDocuments({ _id: { $in: assigned }, status: { $nin: ['archived', 'inactive'] } }) : 0
    const month = manilaDay(now).slice(0, 7)
    const [y, m] = month.split('-').map(Number)
    const next = `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, '0')}`
    sessions = await db.collection('appointments').countDocuments({
      employee_id: e._id, is_archived: { $ne: true }, status: { $nin: ['Cancelled', 'No Show'] },
      payment_state: { $nin: ['awaiting_payment', 'expired', 'failed', 'cancelled'] },
      session_date: { $gte: dayStart(`${month}-01`), $lt: dayStart(`${next}-01`) },
    })
  }
  // The app stores no therapist ratings, so there is no rating to show.
  out.stats = { patients, sessionsThisMonth: sessions, years: out.therapist?.years ?? null, rating: null }
  return out
}

export async function updateTherapist(db, user, value, now) {
  const e = await employeeOf(db, user)
  const needsRecord = ['specialization', 'years_of_experience', 'bio', 'availability'].filter((k) => k in value)
  if (!e && needsRecord.length) throw Object.assign(new Error('Your staff record is not set up yet. Ask your Owner.'), { status: 409, code: 'NO_STAFF_RECORD' })
  if ('specialization' in value && !value.specialization) throw Object.assign(new Error('Please fix the highlighted fields.'), { status: 422, code: 'VALIDATION_ERROR', fields: { specialization: 'Enter your specialization.' } })
  if (e) {
    const set = { updated_at: now }
    const unset = {}
    if (value.full_name) Object.assign(set, splitName(value.full_name, e.last_name))
    if ('phone' in value) { if (value.phone) set.phone = splitPhone(value.phone); else unset.phone = '' }
    if ('specialization' in value) set.specialty = value.specialization
    if ('years_of_experience' in value) set.experience = value.years_of_experience
    if ('bio' in value) set.bio = value.bio // an empty bio is kept so an older saved one does not return
    if ('availability' in value) set.availability = value.availability
    await db.collection('employees').updateOne({ _id: e._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) })
  }
  await saveAccount(db, user, value, now)
}

async function saveAccount(db, user, value, now) {
  const set = { updated_at: now }
  const unset = {}
  if (value.full_name) set.full_name = value.full_name
  for (const key of ['phone', 'about']) {
    if (!(key in value)) continue
    if (value[key]) set[key] = value[key]
    else unset[key] = ''
  }
  await db.collection('users').updateOne({ _id: user._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) })
  const cleared = [['phone', 'phone'], ['about', 'bio']].filter(([k]) => value[k] === '')
  if (cleared.length) await db.collection('user_profiles').updateOne({ user_id: user._id }, { $unset: Object.fromEntries(cleared.map(([, o]) => [`profile.${o}`, ''])) })
}

/* ───────── Patient ───────── */
export async function diagnosisOf(db, p) {
  if (!p) return null
  if (p.condition) return p.condition
  const links = await db.collection('patient_disorders').find({ patient_id: p._id }).toArray()
  const names = links.length ? await db.collection('disorders').find({ _id: { $in: links.map((l) => l.disorder_id) } }).toArray() : []
  if (names.length) return names.map((d) => d.disorder_name).join(', ')
  const last = await db.collection('appointments').find({ patient_id: p._id, condition: { $nin: [null, ''] } }, { projection: { condition: 1 } }).sort({ created_at: -1 }).limit(1).toArray()
  return last[0]?.condition || null
}

// The therapist looking after this record: the active primary assignment, else the therapist of the latest booking.
export async function assignedTherapist(db, p) {
  if (!p) return null
  const links = await db.collection('patient_assign').find({ patient_id: p._id, status: 'active' }).sort({ created_at: -1 }).toArray()
  const link = links.find((l) => l.role === 'primary') || links[0]
  let employeeId = link?.employee_id
  if (!employeeId) {
    const last = await db.collection('appointments').find({ patient_id: p._id, employee_id: { $ne: null }, status: { $in: ['Confirmed', 'Completed'] } }, { projection: { employee_id: 1 } }).sort({ session_date: -1 }).limit(1).toArray()
    employeeId = last[0]?.employee_id
  }
  const e = employeeId ? await db.collection('employees').findOne({ _id: employeeId }, { projection: { first_name: 1, last_name: 1, specialty: 1, position: 1, branch_id: 1 } }) : null
  return e ? { id: String(e._id), name: [e.first_name, e.last_name].filter(Boolean).join(' '), specialization: e.specialty || e.position || '', position: e.position || '', branchId: e.branch_id || null, therapyTypes: link?.therapy_types || [] } : null
}

// 'occupational' | 'speech' | 'physical' | 'cognitive' | 'behavioral' ... from any of the app's wordings.
export function therapyKey(text) {
  const t = lower(text)
  return ['occupational', 'speech', 'physical', 'cognitive', 'behavioral'].find((k) => t.includes(k)) || (/psycholog/.test(t) ? 'cognitive' : null)
}
export function therapyPlan(therapist) {
  const keys = (therapist?.therapyTypes || []).map(therapyKey).filter(Boolean)
  const fallback = therapyKey(therapist?.position) || therapyKey(therapist?.specialization)
  return keys.length ? [...new Set(keys)] : fallback ? [fallback] : []
}

export async function patientView(db, user, out, old, now) {
  const p = await activeRecord(db, user)
  const therapist = await assignedTherapist(db, p)
  const self = isSelf(p, user)
  out.photoUrl = out.photoUrl || (self ? p?.profile_photo?.url : null) || null
  out.phone = user.phone ?? (self ? p?.contact_number : '') ?? old.phone ?? ''
  out.about = user.about ?? old.bio ?? ''
  const birth = p?.birthdate ? new Date(p.birthdate).toISOString().slice(0, 10) : null
  const age = ageOn(p?.birthdate, now)
  const guardian = p && [p.guardian_first_name, p.guardian_last_name].filter(Boolean).join(' ')
  const plan = therapyPlan(therapist)
  out.patient = p ? {
    recordName: recordName(p), isSelf: self, birthDate: birth, age, school: p.school ?? old.school ?? '',
    diagnosis: await diagnosisOf(db, p), therapist: therapist && { id: therapist.id, name: therapist.name, specialization: therapist.specialization },
    therapy: plan[0] || null, memberSince: p.created_at || null, active: !['inactive', 'archived'].includes(p.status),
    guardian: guardian ? { name: guardian, relationship: p.guardian_relationship || '', phone: p.guardian_contact_number || '' } : null,
  } : null

  let done = 0, exercises = 0, progress = null, next = null
  if (p) {
    const monday = new Date(dayStart(manilaDay(now)).getTime() - ((new Date(now.getTime() + 8 * 3600000).getUTCDay() + 6) % 7) * DAY_MS)
    const [completed, missed, games, homework, upcoming] = await Promise.all([
      db.collection('appointments').countDocuments({ patient_id: p._id, status: 'Completed', is_archived: { $ne: true } }),
      db.collection('appointments').countDocuments({ patient_id: p._id, status: 'No Show', is_archived: { $ne: true } }),
      db.collection('game_sessions').countDocuments({ patient_id: p._id, status: 'completed' }),
      db.collection('exercise_assignments').countDocuments({ patient_id: p._id, status: 'Completed', is_archived: { $ne: true } }),
      db.collection('appointments').find({ patient_id: p._id, status: 'Confirmed', is_archived: { $ne: true }, session_date: { $gte: new Date(monday.getTime() - 7 * DAY_MS) } }, { projection: { session_date: 1, start_time: 1 } }).sort({ session_date: 1, start_time: 1 }).toArray(),
    ])
    done = completed
    exercises = games + homework
    // Progress: attendance, the share of finished appointments that were attended. Nothing to show before the first one.
    progress = completed + missed ? Math.round((completed / (completed + missed)) * 100) : null
    next = upcoming.find((a) => startsAt(a) > now)
  }
  out.stats = { sessionsDone: done, exercisesDone: exercises, progress, nextSession: next ? new Date(next.session_date).toISOString().slice(0, 10) : null }
  return out
}

// Booking dates are stored as the UTC calendar day; the time of day is the clinic's (Asia/Manila).
export const startsAt = (a) => new Date(`${new Date(a.session_date).toISOString().slice(0, 10)}T${a.start_time || '00:00'}:00+08:00`)

export async function updatePatient(db, user, value, now) {
  const p = await activeRecord(db, user)
  if (!p && ('date_of_birth' in value || 'school' in value)) throw Object.assign(new Error('There is no patient record linked to your account yet.'), { status: 409, code: 'NO_PATIENT_RECORD' })
  if ('date_of_birth' in value && !value.date_of_birth) throw Object.assign(new Error('Please fix the highlighted fields.'), { status: 422, code: 'VALIDATION_ERROR', fields: { date_of_birth: 'Enter a date of birth.' } })
  const phoneChanged = 'phone' in value && value.phone !== (user.phone ?? p?.contact_number ?? '')
  if (p) {
    const set = {}
    const unset = {}
    // The record's own name and number change only when the record IS the account holder; a child's record is never renamed.
    if (isSelf(p, user)) {
      if (value.full_name) Object.assign(set, splitName(value.full_name, p.last_name))
      if (value.phone) set.contact_number = value.phone
    }
    if (value.date_of_birth) set.birthdate = new Date(`${value.date_of_birth}T00:00:00Z`)
    if ('school' in value) { if (value.school) set.school = value.school; else unset.school = '' }
    if (Object.keys(set).length || Object.keys(unset).length) await db.collection('patients').updateOne({ _id: p._id }, { $set: { ...set, updated_at: now }, ...(Object.keys(unset).length ? { $unset: unset } : {}) })
    if (value.school === '') await db.collection('user_profiles').updateOne({ user_id: user._id }, { $unset: { 'profile.school': '' } })
  }
  const shown = !('phone' in value) && !user.phone && p && isSelf(p, user) ? p.contact_number : ''
  await saveAccount(db, user, shown ? { ...value, phone: shown } : value, now)
  if (phoneChanged) await notifyMinorGuardians(db, user, `The phone number on the account was changed to ${value.phone || '(removed)'}.`, now).catch((e) => console.error('guardian notice failed:', e.message))
}

// When the account looks after a minor, that child's guardian is told about contact changes.
export async function notifyMinorGuardians(db, user, message, now = new Date()) {
  const p = await activeRecord(db, user)
  const age = ageOn(p?.birthdate, now)
  const to = lower(p?.guardian_email)
  if (age === null || age >= 18 || !to) return false
  const text = `${message} This is for the patient ${recordName(p)}. If you did not expect this, contact the clinic.`
  await sendEmail({ to, subject: 'TherapyPro: contact details changed', html: `<p>${esc(text)}</p>`, plain: text })
  return true
}

// After a confirmed email change, the records that find this account by email follow it.
export async function followEmailChange(db, user, old, email, now) {
  const re = { $regex: `^${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
  if (user.role !== 'Patient') return
  await db.collection('patients').updateMany({ email: re }, { $set: { email, updated_at: now } })
  await db.collection('patients').updateMany({ guardian_email: re }, { $set: { guardian_email: email, updated_at: now } })
  await db.collection('appointments').updateMany({ contact_email: re }, { $set: { contact_email: email, updated_at: now } })
}

// A therapist's new (or removed) photo is also shown where the clinic reads staff photos from. `patients.profile_photo` only
// accepts the booking upload (its validator), so a patient's account photo is not copied there; Remove clears their own.
export async function mirrorPhoto(db, user, url, now) {
  if (user.role === 'Therapist') {
    const e = await employeeOf(db, user)
    if (e) await db.collection('employees').updateOne({ _id: e._id }, url ? { $set: { profile_picture: { url, uploaded_at: now }, updated_at: now } } : { $unset: { profile_picture: '' }, $set: { updated_at: now } })
  }
  if (user.role === 'Patient' && !url) {
    const p = await activeRecord(db, user)
    if (p && isSelf(p, user)) await db.collection('patients').updateOne({ _id: p._id }, { $set: { profile_photo: null, updated_at: now } })
  }
}

export { accountRecords }
