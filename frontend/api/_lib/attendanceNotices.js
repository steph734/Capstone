// "Late 5 days in a row" and "Absent without a leave request": find them for one employee, tell them once (in-app + email).
// No new collection: the notification itself carries a key (data.key), so the same streak or absence set is never sent twice.
import mongoose from 'mongoose'
import { Attendance } from './models/attendance.js'
import { LeaveRequest } from './models/leaveRequest.js'
import { exceptionsBetween } from './closures.js'
import { sendEmail } from './brevo.js'
import {
  ABSENT_MIN_DAYS, LATE_STREAK_EVERY, LOOKBACK_DAYS, absentDays, addDays, dateList, dayKey, lateStreak, leaveDaySet,
} from './attendanceRules.js'

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const base = () => (process.env.PUBLIC_APP_URL || 'https://therapypro.app').trim().replace(/\/$/, '')

// Everything needed to judge one employee as of `now`.
export async function employeeStatus(employee, { now = new Date(), includeToday = false } = {}) {
  const today = dayKey(now)
  const from60 = addDays(today, -60)
  const hired = employee.hired_at ? dayKey(employee.hired_at) : from60
  const scans = await Attendance.find({ employee: employee._id, type: 'time_in', attendance_date: { $gte: from60 }, is_archived: { $ne: true } }).sort({ scanned_at: 1 }).lean()
  const timeIn = new Map()
  for (const s of scans) if (!timeIn.has(s.attendance_date)) timeIn.set(s.attendance_date, s.scanned_at)
  const leaves = await LeaveRequest.find({ employee: employee._id, status: { $in: ['pending', 'approved'] }, is_archived: { $ne: true }, end_date: { $gte: new Date(`${from60}T00:00:00Z`) } }).lean()
  const db = mongoose.connection.db
  const closedRows = employee.branch_id && db ? await exceptionsBetween(db, { from: from60, to: today, branchIds: [String(employee.branch_id._id || employee.branch_id)] }).catch(() => []) : []
  const closed = new Set(closedRows.filter((r) => r.type === 'closed').map((r) => r.date))
  const approvedLeave = leaveDaySet(leaves, ['approved'])
  const anyLeave = leaveDaySet(leaves, ['approved', 'pending'])
  const late = lateStreak({ today, timeIn, approvedLeave, closed })
  const windowStart = [addDays(today, -LOOKBACK_DAYS), hired].sort().pop()
  const absent = absentDays({ today, from: windowStart, timeIn, leave: anyLeave, closed, includeToday })
  return { today, late, absent }
}

function emailHtml({ name, kind, dates }) {
  const late = kind === 'late'
  const color = late ? '#F2AA00' : '#D14343'
  const word = late ? 'Late' : 'Absent'
  const wordColor = late ? '#8A5A00' : '#B42318'
  const title = late ? `Late ${dates.length} days in a row` : 'Absent without a leave request'
  const lead = late
    ? 'Your time in was after 8:00 AM on each of these days. Please try to arrive before 8:00 AM.'
    : 'No time in or leave request was found for these days. Please send a leave request for these days, or contact your owner.'
  const pao = `${base()}/attendance/poses/${late ? 'pao-scan-late' : 'pao-scan-warn'}.png`
  const rows = dates.map((k) => `<tr><td style="padding:12px 20px;border-top:1px solid #e8f0ec;font-weight:700">${esc(dateList([k]))}</td><td style="padding:12px 20px;border-top:1px solid #e8f0ec;text-align:right;font-weight:700;color:${wordColor}">${word}</td></tr>`).join('')
  return `<!doctype html><html><body style="margin:0;background:#eef2f0;font-family:Arial,Helvetica,sans-serif;color:#1d3a30">
<div style="max-width:520px;margin:0 auto;padding:24px 12px"><div style="background:#fff;border-radius:20px;overflow:hidden">
<div style="background:${color};padding:22px 24px;color:#fff"><table role="presentation"><tr><td style="padding-right:14px"><img src="${pao}" width="64" height="64" alt="Pao" style="border-radius:50%;background:#fff;display:block"></td><td><div style="font-size:13px;font-weight:700">TherapyPro</div><div style="font-size:21px;font-weight:800">${esc(title)}</div></td></tr></table></div>
<div style="padding:22px 24px"><p style="margin:0 0 8px;font-weight:700">Hi ${esc(name || 'there')},</p><p style="margin:0 0 16px;line-height:1.5">${esc(lead)}</p>
<table role="presentation" width="100%" style="border:1px solid #e0ebe6;border-radius:12px;border-collapse:separate;font-size:15px"><tr><td colspan="2" style="padding:10px 20px;background:#f4f8f6;font-size:12px;letter-spacing:1px;font-weight:800;color:#5f7a70">DATES</td></tr>${rows}</table>
<p style="margin:18px 0"><a href="${base()}/therapist/attendance" style="display:inline-block;background:#1f4d3f;color:#fff;text-decoration:none;font-weight:800;padding:13px 22px;border-radius:12px">Open My Attendance</a></p>
<p style="margin:0;color:#6b7c75;font-size:13px">This is an automated message from TherapyPro. If this is a mistake, please tell your branch secretary or the owner.</p></div></div></div></body></html>`
}
const emailText = ({ name, kind, dates }) => `Hi ${name || 'there'},\n\n${kind === 'late' ? `You were late ${dates.length} days in a row (time in after 8:00 AM): ` : 'No time in or leave request was found for: '}${dateList(dates)}.\n\n${kind === 'late' ? 'Please try to arrive before 8:00 AM.' : 'Please send a leave request for these days, or contact your owner.'}\n\nOpen My Attendance: ${base()}/therapist/attendance\n\nThis is an automated message from TherapyPro.`

// Creates the in-app notice and the email once per key. -> { created, emailed }
export async function notifyOnce(employee, { kind, dates }) {
  const email = String(employee.email || '').toLowerCase()
  if (!email || !dates.length) return { created: false, emailed: false }
  const key = `${kind}:${dates.join(',')}`
  const col = mongoose.connection.db.collection('notifications')
  if (await col.findOne({ recipient_email: email, 'data.key': key }, { projection: { _id: 1 } })) return { created: false, emailed: true }
  const name = [employee.first_name, employee.last_name].filter(Boolean).join(' ')
  const title = kind === 'late' ? `Late ${dates.length} days in a row` : `Absent ${dates.length} days without a leave request`
  const body = kind === 'late' ? `${dateList(dates)}. Please try to arrive before 8:00 AM.` : `${dateList(dates)}. Please send a leave request for these days or contact your owner.`
  await col.insertOne({ recipient_email: email, type: 'attendance', title, body, link: '/therapist/attendance', read: false, created_at: new Date(), data: { key, kind, dates } })
  let emailed = false
  try {
    await sendEmail({ to: email, toName: name || undefined, subject: `TherapyPro: ${title}`, html: emailHtml({ name: employee.first_name, kind, dates }), plain: emailText({ name: employee.first_name, kind, dates }) })
    emailed = true
  } catch (e) { console.error('attendance notice email failed:', e.message) }
  return { created: true, emailed }
}

// Called right after a time in. Tells the employee once and returns what the scanner should show.
export async function noticesAfterTimeIn(employee, now = new Date()) {
  const st = await employeeStatus(employee, { now })
  let lateInfo = null
  if (st.late.count >= LATE_STREAK_EVERY) {
    lateInfo = { count: st.late.count, dates: st.late.dates }
    if (st.late.count % LATE_STREAK_EVERY === 0) await notifyOnce(employee, { kind: 'late', dates: st.late.dates })
  }
  let absentInfo = null
  if (st.absent.length >= ABSENT_MIN_DAYS) {
    absentInfo = { count: st.absent.length, dates: st.absent }
    await notifyOnce(employee, { kind: 'absent', dates: st.absent })
  }
  return { lateInfo, absentInfo }
}

// Do notices already exist (so "Email sent" can show)?
export async function wasNotified(email, kind, dates) {
  if (!email || !dates.length) return false
  const doc = await mongoose.connection.db.collection('notifications').findOne({ recipient_email: String(email).toLowerCase(), 'data.key': `${kind}:${dates.join(',')}` }, { projection: { _id: 1 } })
  return Boolean(doc)
}
