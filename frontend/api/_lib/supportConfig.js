// Help & Support settings: what each role sees, kept in ONE place so the clinic can change it without a code change.
// The Super Admin can override any part by saving a document in `support_settings` (_id 'support'); whatever is missing
// falls back to the defaults below. Support online / offline and the usual reply time come from here, never from the page.
import { ObjectId } from 'mongodb'

export const ROLE_KEY = { Owner: 'owner', Therapist: 'therapist', Patient: 'patient' }

// The category a person picks (role specific) and the stored `category` (the database only allows a fixed list).
export const TOPIC_TO_CATEGORY = {
  owner: { billing: 'billing', appointments: 'question', account: 'account', staff: 'question', bug: 'bug', other: 'other' },
  therapist: { schedule: 'question', patients: 'question', soap: 'question', account: 'account', bug: 'bug', other: 'other' },
  patient: { booking: 'question', payment: 'billing', account: 'account', technical: 'bug', other: 'other' },
}
// How urgent the person says it is (Owner and Therapist only) -> stored priority.
export const URGENCY = { can_wait: 'normal', soon: 'high', blocks_work: 'urgent' }

export const DEFAULTS = {
  support: { online: true, replyHours: 4 },
  contact: { phone: '1-800-555-1234', email: 'support@therapypro.com' },
  tips: {
    owner: 'Add a screenshot and the branch name. It helps support find the problem faster.',
    therapist: 'Add a screenshot and the patient name (no clinical details). It helps support find the problem faster.',
    patient: 'Add a screenshot of the problem. It helps us fix it faster.',
  },
  topics: {
    owner: [
      { id: 'verify-payment', title: 'Verify a patient payment', steps: ['Open Appointments and find Payments to verify.', 'Choose Review payment and check the amount, reference number and receipt.', 'Choose Confirm payment, or Reject with a reason so the guardian can send a new receipt.'] },
      { id: 'branch-manager', title: 'Add a branch or manager', steps: ['New branches are added by the Super Admin. Send a ticket with the branch name and address.', 'A manager is invited by email and accepts the invite.'] },
      { id: 'staff', title: 'Invite and manage staff', steps: ['Open Staff and choose Add staff.', 'Fill in the details, then choose Send login and request documents.', 'Review the documents when they arrive, then finish Review and add.'] },
      { id: 'reschedule', title: 'Reschedule or cancel a session', steps: ['Open Appointments and find the session.', 'Use More to send a reschedule request or cancel it.', 'The guardian is emailed and chooses a new time or a different therapist.'] },
      { id: 'report', title: 'Read the monthly report', steps: ['Open Reports.', 'Choose the month and the branch.', 'Use Export if you need a copy.'] },
    ],
    therapist: [
      { id: 'soap-sign', title: 'Sign and lock a SOAP note', steps: ['Open Notes & Progress and choose the note.', 'Check the four sections, then choose Sign note.', 'Enter your password to lock it. A signed note cannot be edited, only added to.'] },
      { id: 'soap-share', title: 'Share a note with a guardian', steps: ['Open a signed note in Notes & Progress.', 'Choose Share and pick the sections to share.', 'The guardian can read them in Notes.'] },
      { id: 'reschedule', title: 'Reschedule a session', steps: ['Open Appointments and find the session.', 'Choose More, then Reschedule appointment.', 'Pick a reason. The guardian is emailed and chooses a new time.'] },
      { id: 'attendance', title: 'Mark attendance', steps: ['Open Attendance.', 'Scan your ID or use the check-in button.', 'Your time in and out is saved for the day.'] },
      { id: 'patient', title: 'Add or find a patient', steps: ['Open My Patients.', 'Search by name, or choose Add patient.', 'Fill in the guardian details and save.'] },
    ],
    patient: [
      { id: 'book', title: 'Book an appointment', steps: ['Open Appointments and choose New appointment.', 'Pick a therapy type, a therapist, a date and a time.', 'Pay to confirm. Your request is checked by the clinic.'] },
      { id: 'pay', title: 'Pay with GCash or Maya', steps: ['Choose GCash or Maya on the payment screen and scan the QR code.', 'Send the exact amount and take a screenshot of the receipt.', 'Enter the reference number and add the receipt. A person at the clinic checks it.'] },
      { id: 'message', title: 'Message my therapist', steps: ['Open Messages from the sidebar.', "Choose your therapist's name.", 'Type your message and send it.'] },
      { id: 'notes', title: 'Read my session notes', steps: ['Open Notes.', 'You will see the notes your therapist chose to share with you.'] },
    ],
  },
  faq: [
    { q: 'How do I book an appointment?', a: 'Open Appointments, tap New appointment, choose a service, therapist, date and time, then pay to confirm. Your request is checked by the clinic.' },
    { q: 'How do I message my therapist?', a: 'Open Messages from the sidebar, choose your therapist, and type your message at the bottom.' },
    { q: 'How do I pay with GCash or Maya?', a: 'On the payment screen choose GCash or Maya, scan the QR code and send the exact amount. Then enter the reference number and add a screenshot of the receipt. A person at the clinic checks it and you get an email.' },
    { q: 'What if my therapist needs to reschedule?', a: 'You get an email and a notification. Open the link, or the pop-up on Home, then choose to keep the same therapist or pick a different one, and choose a new date and time. Your payment carries over, there is no extra charge.' },
    { q: "Where can I read my child's session notes?", a: 'Open Notes. You will see the notes your therapist chose to share with you.' },
  ],
}

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v)
const merge = (base, over) => {
  if (!isObject(over)) return base
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) out[k] = isObject(base[k]) && isObject(v) ? merge(base[k], v) : v
  return out
}

export async function loadSupportConfig(db) {
  const [row, clinic] = await Promise.all([
    db.collection('support_settings').findOne({ _id: 'support' }).catch(() => null),
    db.collection('clinic_settings').findOne({ _id: 'clinic' }, { projection: { email: 1 } }).catch(() => null),
  ])
  const base = merge(DEFAULTS, { contact: clinic?.email ? { email: clinic.email } : {} })
  const cfg = merge(base, row || {})
  const hours = Number(cfg.support.replyHours)
  return { ...cfg, support: { online: cfg.support.online !== false, replyHours: Number.isFinite(hours) && hours > 0 ? Math.min(hours, 72) : DEFAULTS.support.replyHours } }
}

// What one role may see: its own topics and tip; the contact card and the FAQ are for patients only.
export function configForRole(cfg, role) {
  const key = ROLE_KEY[role]
  return {
    support: cfg.support,
    topics: cfg.topics?.[key] || [],
    tip: cfg.tips?.[key] || '',
    ...(key === 'patient' ? { contact: cfg.contact, faq: cfg.faq || [] } : {}),
  }
}

// ── The people / appointments a ticket may point at (checked again when the ticket is sent) ──
const fmtDay = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
const fmtClock = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
export const appointmentLabel = (a) => `${fmtDay(a.session_date)} · ${fmtClock(a.start_time)}`
const patientName = (p) => [p.first_name, p.last_name].filter(Boolean).join(' ') || p.name || 'Patient'

export async function myPatients(db, user, employee) {
  if (user.role === 'Owner') return db.collection('patients').find({}, { projection: { first_name: 1, last_name: 1 } }).sort({ first_name: 1 }).limit(300).toArray()
  if (user.role === 'Therapist' && employee) {
    const ids = await db.collection('appointments').distinct('patient_id', { employee_id: employee._id, patient_id: { $ne: null } })
    return db.collection('patients').find({ _id: { $in: ids } }, { projection: { first_name: 1, last_name: 1 } }).sort({ first_name: 1 }).limit(300).toArray()
  }
  return []
}
export async function myAppointments(db, user) {
  const email = String(user.email || '').toLowerCase()
  return db.collection('appointments').find({ is_archived: { $ne: true }, $or: [{ booked_by: user._id }, { contact_email: email }] }, { projection: { session_date: 1, start_time: 1 } }).sort({ session_date: -1 }).limit(15).toArray()
}

export async function supportOptions(db, user, employee) {
  if (user.role === 'Owner') {
    const branches = await db.collection('branchs').find({ status: { $nin: ['Archived', 'Draft', 'Declined'] } }, { projection: { branch_name: 1 } }).sort({ branch_name: 1 }).toArray()
    return { branches: branches.map((b) => ({ id: String(b._id), name: b.branch_name })), patients: (await myPatients(db, user)).map((p) => ({ id: String(p._id), name: patientName(p) })) }
  }
  if (user.role === 'Therapist') {
    const branch = employee?.branch_id ? await db.collection('branchs').findOne({ _id: employee.branch_id }, { projection: { branch_name: 1 } }) : null
    return { branch: branch ? { id: String(branch._id), name: branch.branch_name } : null, patients: (await myPatients(db, user, employee)).map((p) => ({ id: String(p._id), name: patientName(p) })) }
  }
  return { appointments: (await myAppointments(db, user)).map((a) => ({ id: String(a._id), label: appointmentLabel(a) })) }
}

export const idOf = (v) => (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) ? new ObjectId(v) : null)
