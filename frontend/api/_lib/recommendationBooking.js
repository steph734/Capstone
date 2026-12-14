// The patient side of "Recommend another session": the month calendar, the held (unpaid) booking, and the link back from the payment.
import { exceptionsForBranchRange, branchOfEmployee, summaryOf } from './closures.js'
import { notify, manilaToday, dayDate, fmtLongDate, fmt12, LIVE_STATUSES } from './sessionRecommendations.js'

const pad = (n) => String(n).padStart(2, '0')

// Day states for one month: available, booked (some live appointment that day), half, closed (clinic closed or Sunday). Past days are marked past.
export async function monthCalendar(db, rec, month) {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const from = `${month}-01`; const to = `${month}-${pad(last)}`
  const branch = await branchOfEmployee(db, rec.therapist_id)
  const exceptions = await exceptionsForBranchRange(db, branch, from, to)
  const busy = await db.collection('appointments').find({
    employee_id: rec.therapist_id, session_date: { $gte: dayDate(from), $lte: dayDate(to) }, status: { $in: [...LIVE_STATUSES, 'Completed'] }, is_archived: { $ne: true },
  }, { projection: { session_date: 1 } }).toArray()
  const booked = new Set(busy.map((a) => new Date(a.session_date).toISOString().slice(0, 10)))
  const today = manilaToday()
  const days = {}
  for (let d = 1; d <= last; d += 1) {
    const key = `${month}-${pad(d)}`
    const ex = exceptions.get(key)
    const sunday = new Date(`${key}T00:00:00Z`).getUTCDay() === 0
    const state = sunday || ex?.type === 'closed' ? 'closed' : ex?.type === 'half' ? 'half' : booked.has(key) ? 'booked' : 'available'
    days[key] = { state, past: key < today, ...(ex ? { closure: summaryOf(ex) } : {}) }
  }
  return { month, days }
}

// A recommendation is booked only when the payment proof has been submitted (the payment screen sends it through payments-item).
export async function markRecommendationBooked(db, appointment) {
  if (!appointment?.recommendation_id) return
  const now = new Date()
  const flipped = await db.collection('session_recommendations').updateOne(
    { _id: appointment.recommendation_id, status: 'Sent' }, { $set: { status: 'Booked', booked_appointment_id: appointment._id, updated_at: now } },
  )
  if (!flipped.modifiedCount) return
  const emp = await db.collection('employees').findOne({ _id: appointment.employee_id }, { projection: { email: 1 } })
  const first = String(appointment.patient_name || 'the patient').split(/\s+/)[0]
  const when = `${fmtLongDate(new Date(appointment.session_date).toISOString().slice(0, 10))}, ${fmt12(appointment.start_time)}`
  await notify(db, { email: emp?.email, type: 'recommendation_booked', title: 'Recommended session booked', body: `${first}'s next session is booked for ${when}. The clinic is checking the payment.`, link: '/therapist/appointments', requestId: appointment._id })
}

