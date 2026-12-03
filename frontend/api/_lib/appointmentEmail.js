import { sendEmail } from './brevo.js'

const BRAND = 'TherapyPro'

function formatPeso(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return `₱${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Escape anything the client sent before dropping it into the HTML body.
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function rows(items) {
  return items
    .filter(([, v]) => v != null && v !== '')
    .map(
      ([label, value, opts = {}]) => `
          <tr>
            <td style="padding:8px 0;color:#6b7c75;">${esc(label)}</td>
            <td style="padding:8px 0;text-align:right;font-weight:${opts.strong ? 700 : 600};${
        opts.strong ? 'font-size:16px;' : ''
      }">${esc(value)}</td>
          </tr>`
    )
    .join('')
}

// The clinic block shared by both emails (same details as Patient Home: see clinicAddress.js).
function clinicRows(clinic) {
  return clinic ? [['Clinic', clinic.name], ['Address', clinic.addressText]] : []
}
function clinicLink(clinic) {
  return clinic?.mapsUrl ? `<p style="margin:14px 0 0;font-size:13px;"><a href="${esc(clinic.mapsUrl)}" style="color:#16a34a;font-weight:700;">Get directions to ${esc(clinic.name || 'the clinic')}</a></p>` : ''
}
const clinicText = (clinic) => (clinic ? [clinic.name && `Clinic: ${clinic.name}`, clinic.addressText && `Address: ${clinic.addressText}`, clinic.mapsUrl && `Directions: ${clinic.mapsUrl}`] : [])

function buildHtml(view) {
  const {
    brand, greetingName, patient, condition, therapist, therapistRole,
    sessionMode, dateStr, timeStr, paymentLabel, total, amountReceived, amountChange, paymentRef, clinic,
  } = view
  const greeting = greetingName ? `Hi ${esc(greetingName)},` : 'Hi,'
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f5faf8;font-family:Arial,Helvetica,sans-serif;color:#2c4a3e;">
    <div style="max-width:520px;margin:0 auto;padding:32px 16px;">
      <div style="background:#fff;border:1px solid #e8f5f0;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 4px;font-size:20px;">Appointment confirmed</h1>
        <p style="margin:0 0 20px;color:#6b7c75;font-size:13px;">${greeting}</p>

        <p style="margin:0 0 20px;font-size:14px;color:#2c4a3e;">
          Your appointment with ${brand} has been successfully booked. Here are the details:
        </p>

        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${rows([
            ['Patient', patient],
            ['Condition', condition],
            ['Therapist', therapistRole ? `${therapist} (${therapistRole})` : therapist],
            ['Session Mode', sessionMode],
            ...clinicRows(clinic),
            ['Date', dateStr],
            ['Time', timeStr],
            ['Payment', paymentLabel],
            ['Reference No.', paymentRef, { strong: false }],
          ])}
          ${
            total
              ? `<tr>
            <td style="padding:14px 0 0;border-top:2px solid #e8f5f0;font-weight:700;font-size:16px;">Total</td>
            <td style="padding:14px 0 0;border-top:2px solid #e8f5f0;text-align:right;font-weight:700;font-size:16px;">${esc(
              total
            )}</td>
          </tr>`
              : ''
          }
          ${rows([
            ['Amount Received', amountReceived],
            ['Amount Change', amountChange],
          ])}
        </table>
        ${clinicLink(clinic)}

        <p style="margin:22px 0 0;font-size:12px;color:#6b7c75;">
          We'll send a reminder before your session. You can reschedule or cancel up to 24 hours
          before the appointment.
        </p>

        <p style="margin:18px 0 0;color:#9aab9f;font-size:11px;">
          If you didn't book this appointment, please contact ${brand} support.
        </p>
      </div>
    </div>
  </body>
</html>`
}

function buildText(view) {
  const {
    brand, greetingName, patient, condition, therapist, therapistRole,
    sessionMode, dateStr, timeStr, paymentLabel, total, amountReceived, amountChange, paymentRef, clinic,
  } = view
  return [
    greetingName ? `Hi ${greetingName},` : 'Hi,',
    '',
    `Your appointment with ${brand} has been successfully booked.`,
    '',
    patient && `Patient: ${patient}`,
    condition && `Condition: ${condition}`,
    therapist && `Therapist: ${therapistRole ? `${therapist} (${therapistRole})` : therapist}`,
    sessionMode && `Session Mode: ${sessionMode}`,
    ...clinicText(clinic),
    dateStr && `Date: ${dateStr}`,
    timeStr && `Time: ${timeStr}`,
    paymentLabel && `Payment: ${paymentLabel}`,
    paymentRef && `Reference No.: ${paymentRef}`,
    total && `Total: ${total}`,
    amountReceived && `Amount Received: ${amountReceived}`,
    amountChange && `Amount Change: ${amountChange}`,
    '',
    "We'll send a reminder before your session. You can reschedule or cancel up to 24 hours before the appointment.",
    '',
    "If you didn't book this appointment, please contact support.",
  ]
    .filter(Boolean)
    .join('\n')
}

// Emails an appointment confirmation to the address the patient entered on the
// booking form. Called by POST /api/send-appointment-confirmation once the
// booking reaches its confirmation step. No database in this prototype, so the
// server formats and sends what the client reports — it does not persist it.
export async function sendAppointmentConfirmationEmail(payload = {}) {
  const email = String(payload.email || '').trim()
  if (!email) throw new Error('Missing email')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid email')

  const view = {
    brand: BRAND,
    // The logged-in patient's own account name — not the guardian fields
    // typed into the booking form, which can be left as placeholder text.
    greetingName: payload.accountName ? String(payload.accountName).trim() : (payload.guardianName ? String(payload.guardianName).trim() : ''),
    patient: payload.patient ? String(payload.patient).trim() : '',
    condition: payload.condition ? String(payload.condition).trim() : '',
    therapist: payload.therapist ? String(payload.therapist).trim() : '',
    therapistRole: payload.therapistRole ? String(payload.therapistRole).trim() : '',
    sessionMode: payload.sessionMode ? String(payload.sessionMode).trim() : '',
    dateStr: payload.date ? String(payload.date).trim() : '',
    timeStr: payload.time ? String(payload.time).trim() : '',
    paymentLabel: payload.payment ? String(payload.payment).trim() : '',
    paymentRef: payload.paymentRef ? String(payload.paymentRef).trim() : '',
    total: formatPeso(payload.total),
    amountReceived: formatPeso(payload.amountReceived),
    amountChange: formatPeso(payload.amountChange),
    // Set by the server (notifyBooked) from the branch record. The public route never forwards it from the browser.
    clinic: payload.clinic && typeof payload.clinic === 'object' ? payload.clinic : null,
  }

  const subjectDate = view.dateStr ? ` — ${view.dateStr}` : ''
  const subjectRef = view.paymentRef ? ` (Ref ${view.paymentRef})` : ''
  const { referenceId } = await sendEmail({
    to: email,
    toName: view.greetingName || undefined,
    subject: `Your ${BRAND} appointment is confirmed${subjectDate}${subjectRef}`,
    html: buildHtml(view),
    plain: buildText(view),
  })

  return { sent: true, referenceId }
}

// Emails the patient's registered address once a therapist accepts or
// declines their appointment request (see appointments-respond.js).
export async function sendAppointmentStatusEmail({ email, guardianName, patient, therapist, therapistRole, dateStr, timeStr, accepted, clinic = null }) {
  const to = String(email || '').trim()
  if (!to) throw new Error('Missing email')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error('Invalid email')

  const greeting = guardianName ? `Hi ${esc(guardianName)},` : 'Hi,'
  const heading = accepted ? 'Appointment accepted' : 'Appointment declined'
  const lead = accepted
    ? `Good news! ${therapist ? esc(therapist) : 'Your therapist'} has accepted the appointment request for ${esc(patient || 'your patient')}.`
    : `${therapist ? esc(therapist) : 'Your therapist'} is unable to take the appointment request for ${esc(patient || 'your patient')}.`
  const footer = accepted
    ? "We'll send a reminder before the session. You can reschedule or cancel up to 24 hours before the appointment."
    : 'Please book a new appointment at a different time, or with another therapist, from your dashboard.'

  const html = `<!doctype html>
<html>
  <body style="margin:0;background:#f5faf8;font-family:Arial,Helvetica,sans-serif;color:#2c4a3e;">
    <div style="max-width:520px;margin:0 auto;padding:32px 16px;">
      <div style="background:#fff;border:1px solid #e8f5f0;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 4px;font-size:20px;">${heading}</h1>
        <p style="margin:0 0 20px;color:#6b7c75;font-size:13px;">${greeting}</p>
        <p style="margin:0 0 20px;font-size:14px;color:#2c4a3e;">${lead}</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${rows([
            ['Patient', patient],
            ['Therapist', therapistRole ? `${therapist} (${therapistRole})` : therapist],
            ...(accepted ? clinicRows(clinic) : []),
            ['Date', dateStr],
            ['Time', timeStr],
          ])}
        </table>
        ${accepted ? clinicLink(clinic) : ''}
        <p style="margin:20px 0 0;font-size:13px;color:#6b7c75;">${footer}</p>
      </div>
      <p style="text-align:center;color:#9fb0a9;font-size:11px;margin-top:16px;">${BRAND}</p>
    </div>
  </body>
</html>`

  const plain = [
    greeting.replace(/&#39;/g, "'"),
    '',
    lead.replace(/&#39;/g, "'"),
    '',
    patient && `Patient: ${patient}`,
    therapist && `Therapist: ${therapistRole ? `${therapist} (${therapistRole})` : therapist}`,
    dateStr && `Date: ${dateStr}`,
    timeStr && `Time: ${timeStr}`,
    ...(accepted ? clinicText(clinic) : []),
    '',
    footer,
  ].filter(Boolean).join('\n')

  const { referenceId } = await sendEmail({
    to,
    toName: guardianName || undefined,
    subject: `${BRAND}: ${heading}${dateStr ? ` — ${dateStr}` : ''}`,
    html,
    plain,
  })
  return { sent: true, referenceId }
}
