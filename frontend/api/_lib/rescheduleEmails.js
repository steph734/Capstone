// Emails for "the therapist needs to reschedule". They carry the booking only (service, date, time, place): never anything clinical.
const BRAND = 'TherapyPro'
const CLINIC_LINE = 'Brickpath Therapy Center, Davao City'
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const first = (s) => String(s || '').trim().split(/\s+/)[0] || ''

export const fmtDate = (key, opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
export const fmtClock = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
// "1:00 to 2:00 PM"; "11:00 AM to 12:00 PM" when the two halves differ.
export const fmtRange = (start, end) => { const a = fmtClock(start), b = fmtClock(end); return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} to ${b}` : `${a} to ${b}` }

const BECAUSE = { emergency: 'because of an emergency', illness: 'because of illness', schedule_conflict: 'because of a schedule conflict', room_unavailable: 'because a room or equipment is unavailable', other: '' }
const BOLD = { emergency: 'emergency', illness: 'illness', schedule_conflict: 'schedule conflict', room_unavailable: 'room or equipment is unavailable' }

const shell = (inner) => `<!doctype html><html><body style="margin:0;background:#eaeeec;font-family:Inter,Arial,Helvetica,sans-serif;color:#1b3a30;">
<div style="max-width:560px;margin:0 auto;padding:24px 12px;">
<div style="background:#234B3F;color:#fff;border-radius:18px 18px 0 0;padding:26px 28px;font-size:22px;font-weight:700;">${BRAND}</div>
<div style="background:#fff;border-radius:0 0 18px 18px;padding:28px;font-size:15px;line-height:1.6;">${inner}</div>
<p style="text-align:center;font-size:13px;color:#5f7a70;">${CLINIC_LINE}</p></div></body></html>`
const box = (label, when, sub) => `<div style="margin:16px 0;padding:16px 18px;border:1px solid #f6d9a8;border-radius:14px;background:#fff8ee;"><div style="font-size:12px;font-weight:700;letter-spacing:.06em;color:#5f7a70;">${esc(label)}</div><div style="font-size:17px;font-weight:700;">${esc(when)}</div><div style="color:#5f7a70;">${esc(sub)}</div></div>`
const button = (href, label) => `<p style="margin:20px 0;"><a href="${esc(href)}" style="display:inline-block;padding:15px 30px;border-radius:12px;background:#234B3F;color:#fff;font-weight:700;text-decoration:none;">${esc(label)}</a></p>`

const when = (o) => `${fmtDate(o.date)} · ${fmtRange(o.start, o.end)}`
const subLine = (o) => [`${o.service} session`, o.place].filter(Boolean).join(' · ')

// info: { guardianName, patientName, therapistName, service, place, original: {date,start,end}, reasonCode, message, link, daysLeft? }
export function requestEmail(info) {
  if (info.reasonCode === 'clinic_closed') return closureRequestEmail(info)
  const patient = first(info.patientName) || 'your child'
  const subject = `Please choose a new time for ${patient}'s session on ${fmtDate(info.original.date, { month: 'short', day: 'numeric' })}`
  const because = BECAUSE[info.reasonCode] || ''
  const lineHtml = `${esc(info.therapistName)} had to reschedule ${esc(patient)}'s session${because ? ` ${esc(because).replace(esc(BOLD[info.reasonCode]), `<b>${esc(BOLD[info.reasonCode])}</b>`)}` : ''}. We are sorry for the change.`
  const reminder = info.daysLeft ? `<p><b>Reminder:</b> ${info.daysLeft === 1 ? 'only 1 day is' : `${info.daysLeft} days are`} left to choose.</p>` : ''
  const note = info.message ? `<p style="font-style:italic;color:#3d5a50;">"${esc(info.message)}" ${esc(first(info.therapistName))}</p>` : ''
  const closing = `Your payment carries over, there is no extra charge. ${info.daysLeft ? '' : 'Please choose within 7 days. '}The link opens after you sign in. If no time works, reply to the clinic and we will help.`
  return {
    subject: info.daysLeft ? `Reminder: ${subject}` : subject,
    html: shell(`<p>Hi ${esc(first(info.guardianName) || 'there')},</p>${reminder}<p>${lineHtml}</p>${box('ORIGINAL APPOINTMENT', when(info.original), subLine(info))}${note}${button(info.link, 'Choose a new time')}<p style="font-size:13px;color:#5f7a70;">${closing}</p>`),
    plain: [`Hi ${first(info.guardianName) || 'there'},`, '', `${info.therapistName} had to reschedule ${patient}'s session${because ? ` ${because}` : ''}. We are sorry for the change.`, `Original appointment: ${when(info.original)} (${subLine(info)})`, info.message ? `"${info.message}"` : '', '', `Choose a new time: ${info.link}`, closing, '', CLINIC_LINE].join('\n'),
  }
}

// A calendar file for the new time (clinic time is UTC+8, no daylight saving).
export function icsFor({ id, date, start, end, service, place, therapistName }) {
  const z = (t) => new Date(`${date}T${t}:00+08:00`).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1')
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TherapyPro//EN', 'BEGIN:VEVENT', `UID:${id}-${date}${start}@therapypro`, `DTSTAMP:${z(start)}`, `DTSTART:${z(start)}`, `DTEND:${z(end)}`, `SUMMARY:${clean(`${service} session with ${therapistName}`)}`, `LOCATION:${clean(place)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
}

// info: { guardianName, patientName, therapistName, service, place, next: {date,start,end}, original }
export function confirmedEmail(info) {
  const patient = first(info.patientName) || 'your child'
  return {
    subject: `New time confirmed for ${patient}'s session`,
    html: shell(`<p>Hi ${esc(first(info.guardianName) || 'there')},</p><p>${esc(patient)} is booked with ${esc(info.therapistName)} at the new time. The calendar file is attached.</p>${box('NEW APPOINTMENT', when(info.next), subLine(info))}<p style="color:#8da39a;text-decoration:line-through;">${esc(when(info.original))}</p><p style="font-size:13px;color:#5f7a70;">Your payment carries over, there is no extra charge.</p>`),
    plain: `${patient} is booked with ${info.therapistName}: ${when(info.next)} (${subLine(info)}). Was: ${when(info.original)}. Your payment carries over, there is no extra charge.`,
  }
}

// To the therapist a guardian chose instead of the original one. Booking details only: no diagnosis, condition or notes.
// info: { therapistName, originalName, patientName, service, minutes, date, start, end, place, mode, link }
export function assignedEmail(info) {
  const subject = `New appointment assigned to you: ${info.patientName}, ${fmtDate(info.date, { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '')}`
  const rows = [['Patient', info.patientName], ['Service', `${info.service} session · ${info.minutes} min`], ['Date', fmtDate(info.date)], ['Time', fmtRange(info.start, info.end)], ['Branch', `${info.place}, ${info.mode}`]]
  const lead = `A guardian chose you for a rescheduled session. The original therapist, ${info.originalName}, was not available.`
  const closing = 'The appointment is already confirmed and the payment is verified. The link opens after you sign in. Cannot take this session? Tell the clinic as soon as possible so the guardian can be helped.'
  const footer = `This email has no clinical details. ${CLINIC_LINE}.`
  const table = `<table role="presentation" style="width:100%;border-collapse:collapse;margin:18px 0;border:1px solid #e1eee8;border-radius:14px;background:#f6faf8;">${rows.map(([k, v]) => `<tr><td style="padding:10px 16px;color:#5f7a70;width:34%;">${esc(k)}</td><td style="padding:10px 16px;font-weight:700;">${esc(v)}</td></tr>`).join('')}</table>`
  return {
    subject,
    html: `<!doctype html><html><body style="margin:0;background:#eaeeec;font-family:Inter,Arial,Helvetica,sans-serif;color:#1b3a30;"><div style="max-width:560px;margin:0 auto;padding:24px 12px;"><div style="background:#234B3F;color:#fff;border-radius:18px 18px 0 0;padding:26px 28px;font-size:22px;font-weight:700;">${BRAND}</div><div style="background:#fff;border-radius:0 0 18px 18px;padding:28px;font-size:15px;line-height:1.6;"><p>Hi ${esc(first(info.therapistName))},</p><p>${esc(lead)}</p>${table}${button(info.link, 'Open in TherapyPro')}<p style="font-size:13px;color:#5f7a70;">${closing}</p></div><p style="text-align:center;font-size:13px;color:#5f7a70;">${esc(footer)}</p></div></body></html>`,
    plain: [`Hi ${first(info.therapistName)},`, '', lead, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', `Open in TherapyPro: ${info.link}`, closing, '', footer].join('\n'),
  }
}

export function therapistEmail(info) {
  const line = info.kind === 'expired'
    ? `The guardian did not pick a new time for ${info.patientName} (was ${when(info.original)}). Open Appointments to send a new request or cancel.`
    : `A new time was picked for ${info.patientName}: ${when(info.next)} (was ${when(info.original)}).`
  return { subject: info.kind === 'expired' ? `Reschedule request expired: ${info.patientName}` : `New time picked: ${info.patientName}`, html: shell(`<p>Hi ${esc(first(info.therapistName))},</p><p>${esc(line)}</p>`), plain: line }
}

// The clinic closed (or shortened) a day: the booking stays, the guardian picks a new time. Booking details and the reason only.
function closureRequestEmail(info) {
  const patient = first(info.patientName) || 'your child'
  const day = fmtDate(info.original.date, { weekday: 'short', month: 'short', day: 'numeric' })
  const subject = `Your appointment on ${day} needs a new time`
  const lead = info.closureText || 'The clinic changed its hours for that day.'
  const reason = info.reasonLabel ? `Reason: ${info.reasonLabel}${info.message ? `. ${info.message}` : ''}` : ''
  const reminder = info.daysLeft ? `<p><b>Reminder:</b> ${info.daysLeft === 1 ? 'only 1 day is' : `${info.daysLeft} days are`} left to choose.</p>` : ''
  const closing = `Your payment carries over, there is no extra charge. ${info.daysLeft ? '' : 'Please choose within 7 days. '}The link opens after you sign in.`
  return {
    subject: info.daysLeft ? `Reminder: ${subject}` : subject,
    html: shell(`<p>Hi ${esc(first(info.guardianName) || 'there')},</p>${reminder}<p>${esc(lead)} ${esc(patient)}'s session needs a new time. We are sorry for the change.</p>${reason ? `<p>${esc(reason)}</p>` : ''}${box('ORIGINAL APPOINTMENT', when(info.original), subLine(info))}${button(info.link, 'Choose a new time')}<p style="font-size:13px;color:#5f7a70;">${closing}</p>`),
    plain: [`Hi ${first(info.guardianName) || 'there'},`, '', `${lead} ${patient}'s session needs a new time.`, reason, `Original appointment: ${when(info.original)} (${subLine(info)})`, '', `Choose a new time: ${info.link}`, closing, '', CLINIC_LINE].join('\n'),
  }
}
