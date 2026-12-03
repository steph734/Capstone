// The Super Admin sandbox (therapypro_sandbox): ONLY fake people and fake emails (*.example.test), never a password.
// Shared by scripts/seed-sandbox.mongosh.js (first seed) and POST /api/super-admin/sandbox/reset (Reset sandbox).
// CommonJS so mongosh can require() it and the ES-module API can import it.
//
// What it holds: 1 demo branch, 1 owner, 2 therapists, 6 patients (one is a minor with a guardian), sessions in the past
// and the future, one payment awaiting the Owner's check, one active home therapy plan. The game / Pao / plan catalogue
// (no personal data) is copied from production so the modules render the same way.

const SANDBOX_SUFFIX = 'sandbox'
// Reference data copied as-is from production: catalogues only, nothing about a person.
const CATALOGUE = ['games', 'game_versions', 'badges', 'clothes', 'pao_hair', 'pao_themes', 'pao_poses_expressions', 'plan_features', 'disorders', 'clinic_settings']

const DEMO = {
  owner: { email: 'demo.owner@example.test', first: 'Olivia', last: 'Demo' },
  therapists: [
    { email: 'demo.therapist1@example.test', first: 'Theo', last: 'Demo', position: 'Occupational Therapist', type: 'Occupational' },
    { email: 'demo.therapist2@example.test', first: 'Sofia', last: 'Demo', position: 'Speech Therapist', type: 'Speech' },
  ],
  // `guardian` = the account belongs to a parent and the patient record is a child (the minor).
  patients: [
    { email: 'demo.patient@example.test', first: 'Paolo', last: 'Demo', born: '1996-04-12', gender: 'Male', therapist: 0, condition: 'Stroke recovery' },
    { email: 'demo.patient2@example.test', first: 'Bea', last: 'Demo', born: '1989-09-03', gender: 'Female', therapist: 1, condition: 'Aphasia' },
    { email: 'demo.patient3@example.test', first: 'Carlo', last: 'Demo', born: '2001-01-22', gender: 'Male', therapist: 0, condition: 'Hand injury' },
    { email: 'demo.patient4@example.test', first: 'Dana', last: 'Demo', born: '1993-06-30', gender: 'Female', therapist: 1, condition: 'Stuttering' },
    { email: 'demo.patient5@example.test', first: 'Eli', last: 'Demo', born: '1978-11-08', gender: 'Male', therapist: 0, condition: 'Parkinson disease' },
    { email: 'demo.guardian@example.test', first: 'Mika', last: 'Demo', born: '2017-03-15', gender: 'Female', therapist: 1, condition: 'Speech delay', guardian: { first: 'Grace', last: 'Demo', relationship: 'Mother' } },
  ],
}
const DEMO_EMAILS = [DEMO.owner.email, ...DEMO.therapists.map((t) => t.email), ...DEMO.patients.map((p) => p.email)]

// The calendar day `offset` days from `now` in Asia/Manila, stored like a booking stores it (midnight UTC of that day).
function manilaDay(now, offset) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now.getTime() + offset * 86400000))
  const get = (t) => Number(p.find((x) => x.type === t).value)
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')))
}
const SLOTS = [['09:00', '10:00', '9:00 - 10:00 AM'], ['10:00', '11:00', '10:00 - 11:00 AM'], ['13:00', '14:00', '1:00 - 2:00 PM'], ['15:00', '16:00', '3:00 - 4:00 PM']]

// -> { collection name: documents[] }. `ObjectId` is the BSON class (mongosh global or require('mongodb').ObjectId).
function buildSandbox({ ObjectId, now = new Date(), gameIds = [] }) {
  const id = () => new ObjectId()
  const base = { created_at: now, updated_at: now }
  const user = (email, name, role, extra = {}) => ({
    // No password field at all: demo accounts are only ever opened by a Super Admin from Open modules, never signed in to.
    _id: id(), username: email.split('@')[0], full_name: name, role, email,
    is_verified: true, status: 'Active', is_locked: false, is_archived: false, failed_login_attempts: 0, ...base, ...extra,
  })

  const owner = user(DEMO.owner.email, `${DEMO.owner.first} ${DEMO.owner.last}`, 'Owner')
  const branchId = id()
  const hours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, { open: '08:00', close: '17:00', closed: false }]).concat([['sun', { open: '08:00', close: '17:00', closed: true }]]))
  const branch = {
    _id: branchId, branch_name: 'Demo Main Branch', address: '1 Sample Street, Demo City', street: '1 Sample Street', city: 'Demo City', province: 'Demo Province',
    contact_number: '09000000000', email: 'demo.branch@example.test', status: 'Active', therapist_capacity: 10, owner_id: owner._id,
    services: ['Occupational', 'Speech', 'Physical'], hours, ...base,
  }

  const therapistUsers = DEMO.therapists.map((t) => user(t.email, `${t.first} ${t.last}`, 'Therapist'))
  const employees = DEMO.therapists.map((t, i) => ({
    _id: id(), user_id: therapistUsers[i]._id, branch_id: branchId, first_name: t.first, middle_name: '', last_name: t.last, position: t.position, specialty: t.position,
    email: t.email, phone: { country_code: '+63', number: `900000000${i + 1}` }, gender: i ? 'female' : 'male', employee_id: `DEMO-T${i + 1}`,
    employment_type: 'Full-time', status: 'active', hired_at: new Date(now.getTime() - 400 * 86400000), approved_at: now, ...base,
  }))

  const patientUsers = DEMO.patients.map((p) => user(p.email, p.guardian ? `${p.guardian.first} ${p.guardian.last}` : `${p.first} ${p.last}`, 'Patient', { phone: '09000000100', about: 'Demo account for the Super Admin sandbox.' }))
  const patients = DEMO.patients.map((p, i) => ({
    _id: id(), user_id: patientUsers[i]._id, first_name: p.first, middle_name: null, last_name: p.last, nickname: null, gender: p.gender,
    birthdate: new Date(`${p.born}T00:00:00Z`), address: 'Demo City', contact_number: '09000000100', email: p.email, profile_photo: null,
    ...(p.guardian ? { guardian_first_name: p.guardian.first, guardian_last_name: p.guardian.last, guardian_relationship: p.guardian.relationship, guardian_contact_number: '09000000101', guardian_email: p.email } : {}),
    ...base,
  }))
  const assigns = DEMO.patients.map((p, i) => ({
    _id: id(), patient_id: patients[i]._id, employee_id: employees[p.therapist]._id, branch_id: branchId, role: 'primary', status: 'active',
    therapy_types: [DEMO.therapists[p.therapist].type], start_date: new Date(now.getTime() - 60 * 86400000), assigned_by: owner._id, ...base,
  }))

  const appointments = []
  const payments = []
  const attempts = []
  const appt = (pi, offset, slot, status, extra = {}) => {
    const p = DEMO.patients[pi]
    const t = DEMO.therapists[p.therapist]
    const [start, end, label] = SLOTS[slot]
    const a = {
      _id: id(), employee_id: employees[p.therapist]._id, patient_id: patients[pi]._id, booked_by: patientUsers[pi]._id,
      patient_name: `${p.first} ${p.last}`, therapist_name: `${t.first} ${t.last}`, therapist_role: t.position,
      guardian_name: p.guardian ? `${p.guardian.first} ${p.guardian.last}` : null, contact_number: '09000000100', contact_email: p.email,
      session_date: manilaDay(now, offset), start_time: start, end_time: end, time_slot_label: label, session_mode: 'In-Person', session_type: t.type,
      condition: p.condition, status, total_due: 800, payment_method: 'GCash QR', is_archived: false, source: 'booking', ...base, ...extra,
    }
    appointments.push(a)
    if (['Completed', 'Confirmed'].includes(status)) {
      const payId = id()
      a.payment_id = payId
      a.payment_state = 'paid'
      a.payment = { amountCentavos: 80000, method: 'gcash', paidAt: a.created_at, referenceNo: `DEMO${appointments.length}000`, status: 'verified', verifiedAt: a.created_at, verifiedBy: 'demo.owner@example.test' }
      a.decision = 'accepted'
      payments.push({ _id: payId, PaymentID: `DEMO-PAY-${appointments.length}`, payment_for: 'appointment', appointment_id: a._id, patient_id: a.patient_id, amount: 800, currency: 'PHP', method: 'gcash', payment_date: a.created_at, status: 'completed', reference_number: `DEMO${appointments.length}000`, ...base })
    }
    return a
  }
  // Past sessions (completed) and upcoming ones (confirmed).
  ;[[0, -21, 0], [0, -14, 0], [1, -10, 1], [2, -7, 2], [3, -5, 1], [5, -3, 3], [4, -2, 2]].forEach(([pi, off, s]) => appt(pi, off, s, 'Completed'))
  ;[[0, 2, 0], [1, 3, 1], [5, 4, 3], [3, 6, 2]].forEach(([pi, off, s]) => appt(pi, off, s, 'Confirmed'))
  // One payment waiting for the Owner's check (QR receipt submitted).
  const waiting = appt(2, 5, 1, 'Pending', { payment_state: 'pending_verification', hold_expires_at: new Date(now.getTime() + 24 * 3600000) })
  attempts.push({
    _id: id(), idempotency_key: `demo-${String(waiting._id)}`, appointment_id: waiting._id, patient_id: waiting.patient_id, method: 'gcash', amount: 800, amount_centavos: 80000, currency: 'PHP',
    status: 'pending_verification', provider_ref: '1234567890123', reference_digits: '1234567890123', reference_display: '1234 567 890 123', reference_last4: '0123',
    payer: { name: 'Carlo Demo', email: DEMO.patients[2].email, phone: '09000000100' }, sent_confirmed_at: now, qr_submitted_at: now, ...base,
  })

  // One active home therapy plan for the minor.
  const minorIdx = DEMO.patients.findIndex((p) => p.guardian)
  const plan = {
    _id: id(), patient_id: patients[minorIdx]._id, therapist_id: employees[DEMO.patients[minorIdx].therapist]._id, branch_id: branchId,
    starts_at: manilaDay(now, -1), ends_at: manilaDay(now, 13), days: ['mon', 'wed', 'fri', 'sat'], daily_start: '08:00', daily_end: '19:00', daily_limit_minutes: 20,
    goal_per_game_per_week: 3, notify_caregiver: false, save_to_progress: true, auto_level_up: true,
    games: gameIds.slice(0, 3).map((g, i) => ({ game_id: g, order: i + 1, source: 'therapist' })), status: 'active', ...base,
  }

  const pao = patients.map((p, i) => ({
    _id: id(), patient_id: p._id, level: 1 + (i % 3), xp: 20 * i, total_xp: 100 * i + 20 * i, games_completed: i * 2, perfect_games: i, games_in_a_row: 0, best_games_in_a_row: i,
    categories_completed: [], voice_language: 'en', last_played_at: null, stats: { intelligence: 1, focus: 1, resistance: 1, creativity: 1, speed: 1, memory: 1 },
    equipped: { hair: null, hats: null, clothes: null, pants: null, shoes: null }, ...base,
  }))

  return {
    users: [owner, ...therapistUsers, ...patientUsers], branchs: [branch], employees, patients, patient_assign: assigns,
    appointments, payments, payment_attempts: attempts, home_practice_plans: [plan], pao_profiles: pao,
  }
}

// Drops every collection in the sandbox, copies the catalogue from production and inserts the demo data.
// Native driver Db objects. Refuses anything that is not a separate *sandbox database.
async function resetSandbox(prodDb, sandboxDb, { ObjectId, now = new Date() } = {}) {
  if (!sandboxDb || sandboxDb.databaseName === prodDb.databaseName || !sandboxDb.databaseName.endsWith(SANDBOX_SUFFIX)) throw new Error('Refusing to reset: the sandbox must be its own *sandbox database.')
  for (const c of await sandboxDb.listCollections({}, { nameOnly: true }).toArray()) {
    if (!c.name.startsWith('system.')) await sandboxDb.collection(c.name).drop().catch(() => {})
  }
  const copied = {}
  for (const name of CATALOGUE) {
    const docs = await prodDb.collection(name).find({}).limit(5000).toArray()
    if (docs.length) await sandboxDb.collection(name).insertMany(docs, { ordered: false })
    copied[name] = docs.length
  }
  const gameIds = (await sandboxDb.collection('games').find({}, { projection: { _id: 1 } }).limit(3).toArray()).map((g) => g._id)
  const data = buildSandbox({ ObjectId, now, gameIds })
  const inserted = {}
  for (const [name, docs] of Object.entries(data)) {
    if (docs.length) await sandboxDb.collection(name).insertMany(docs)
    inserted[name] = docs.length
  }
  await sandboxDb.collection('sandbox_meta').insertOne({ _id: 'seed', seeded_at: now, version: 1 })
  return { copied, inserted }
}

module.exports = { buildSandbox, resetSandbox, DEMO, DEMO_EMAILS, CATALOGUE, SANDBOX_SUFFIX }
