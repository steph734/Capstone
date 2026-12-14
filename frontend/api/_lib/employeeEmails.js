// ESM port of backend/utils/employeeEmails.js — same templates, now sent
// through this app's Brevo helper instead of backend/utils/email.js.
import { sendEmail } from './brevo.js'

const BRAND = 'TherapyPro'

function appBase() {
  const base = (process.env.PUBLIC_APP_URL || '').trim().replace(/\/$/, '')
  return base || 'https://therapypro.app'
}
function setPasswordUrl(token) {
  return `${appBase()}/set-password?token=${encodeURIComponent(token)}`
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ── Application received ────────────────────────────────────────────────────

function buildApplicationReceivedHtml({ name }) {
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'
  return `<!doctype html>
<html><body style="margin:0;background:#f5faf8;font-family:Arial,Helvetica,sans-serif;color:#2c4a3e;">
<div style="max-width:520px;margin:0 auto;padding:32px 16px;">
<div style="background:#fff;border:1px solid #e8f5f0;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 4px;font-size:20px;">Application received</h1>
<p style="margin:0 0 20px;color:#6b7c75;font-size:13px;">${greeting}</p>
<p style="margin:0 0 16px;font-size:14px;">Thanks for joining ${BRAND}. Your details and documents have been submitted and are now being processed for review.</p>
<p style="margin:0 0 20px;font-size:14px;">You can expect a decision within <strong>2–3 working days</strong>. We'll be in touch once your application has been reviewed.</p>
<p style="margin:18px 0 0;color:#9aab9f;font-size:11px;">If you weren't expecting this email, you can ignore it.</p>
</div></div></body></html>`
}
function buildApplicationReceivedText({ name }) {
  return [
    name ? `Hi ${name},` : 'Hi,', '',
    `Thanks for joining ${BRAND}. Your details and documents have been submitted and are now being processed for review.`,
    'You can expect a decision within 2-3 working days.', '',
    "If you weren't expecting this email, you can ignore it.",
  ].join('\n')
}
export async function sendApplicationReceivedEmail({ email, name }) {
  return sendEmail({
    to: email, toName: name || undefined,
    subject: `Your ${BRAND} application is being processed`,
    html: buildApplicationReceivedHtml({ name }),
    plain: buildApplicationReceivedText({ name }),
  })
}

// ── Hired ────────────────────────────────────────────────────────────────────

// One "You're hired!" template. `extra` is the block under the button; `tempPassword` is null when they already chose one.
function buildHiredHtml({ name, email, tempPassword, link, extra = '' }) {
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'
  return `<!doctype html>
<html><body style="margin:0;background:#05100b;font-family:Arial,Helvetica,sans-serif;color:#e7f3ee;">
<div style="max-width:480px;margin:0 auto;padding:32px 16px;">
<div style="background:#0d1a14;border:1px solid #1c2e26;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 4px;font-size:20px;color:#3ddc84;">You're hired!</h1>
<p style="margin:0 0 20px;color:#c9d8d1;font-size:13px;">${greeting}</p>
<p style="margin:0 0 20px;font-size:14px;font-weight:700;color:#f2faf6;">Congratulations, your application to join ${BRAND} has been approved. ${tempPassword ? "Here's your temporary login:" : 'Sign in with your email and the password you chose.'}</p>
<table style="width:100%;border-collapse:collapse;margin:0 0 20px;">
<tr><td style="padding:14px 16px 0;background:#102820;border:1px solid #1f3b2e;border-radius:12px 12px 0 0;font-size:11px;color:#8fa89c;">Login email</td></tr>
<tr><td style="padding:0 16px 14px;background:#102820;border-left:1px solid #1f3b2e;border-right:1px solid #1f3b2e;font-size:15px;font-weight:700;color:#5fd8a0;">${escapeHtml(email)}</td></tr>
${tempPassword ? `<tr><td style="padding:0 16px;background:#102820;border-left:1px solid #1f3b2e;border-right:1px solid #1f3b2e;font-size:11px;color:#8fa89c;">Temporary password</td></tr>
<tr><td style="padding:0 16px 16px;background:#102820;border:1px solid #1f3b2e;border-top:none;border-radius:0 0 12px 12px;font-size:15px;font-weight:700;letter-spacing:0.5px;color:#f2faf6;">${escapeHtml(tempPassword)}</td></tr>` : '<tr><td style="padding:0;background:#102820;border:1px solid #1f3b2e;border-top:none;border-radius:0 0 12px 12px;"></td></tr>'}
</table>
<p style="margin:0 0 20px;text-align:center;"><a href="${link}" style="display:inline-block;background:#22c55e;color:#062412;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">${tempPassword ? 'Set your password' : 'Sign in'}</a></p>
${extra}<p style="margin:0;font-size:12px;line-height:1.6;color:#8fa89c;">${tempPassword ? "This link takes you straight to setting a permanent password — you won't be able to use the account until you do. " : ''}If you weren't expecting this email, contact your branch owner.</p>
</div></div></body></html>`
}
function buildHiredText({ name, email, tempPassword, link, extra = [] }) {
  return [
    name ? `Hi ${name},` : 'Hi,', '',
    `Congratulations, your application to join ${BRAND} has been approved. ${tempPassword ? "Here's your temporary login:" : 'Sign in with your email and the password you chose.'}`, '',
    `Login email: ${email}`, ...(tempPassword ? [`Temporary password: ${tempPassword}`] : []), '',
    `${tempPassword ? 'Set your password' : 'Sign in'}: ${link}`, '',
    ...extra,
    ...(tempPassword ? ["This link takes you straight to setting a permanent password — you won't be able to use the account until you do."] : []),
    "If you weren't expecting this email, contact your branch owner.",
  ].join('\n')
}
export async function sendHiredEmail({ email, name, tempPassword, setupToken }) {
  return sendEmail({
    to: email, toName: name || undefined,
    subject: `You're hired at ${BRAND} — set your password`,
    html: buildHiredHtml({ name, email, tempPassword, link: setPasswordUrl(setupToken) }),
    plain: buildHiredText({ name, email, tempPassword, link: setPasswordUrl(setupToken) }),
  })
}

// Staff added by the owner. documentsBy 'owner': login only. 'employee': also asks for the missing documents.
export function buildStaffLogin({ name, email, tempPassword, link, documentsBy, missing = [] }) {
  const rule = 'border-top:1px solid #1f3b2e;padding-top:18px;margin:0 0 20px;'
  let extra = ''
  let text = []
  if (documentsBy === 'owner') {
    const line = 'Your documents are already on file, so there is nothing to upload.'
    extra = `<div style="${rule}"><p style="margin:0;font-size:13px;color:#c9d8d1;">&#10003;&nbsp; ${line}</p></div>`
    text = [line, '']
  } else if (missing.length) {
    const title = 'One more thing: upload your documents'
    const which = missing.length === 1 ? 'this document' : `these ${missing.length} documents`
    const body = `After you set your password, you will be asked to upload ${which} so the clinic can finish your onboarding. PDF, JPG or PNG, up to 5MB each.`
    extra = `<div style="${rule}"><h2 style="margin:0 0 8px;font-size:16px;color:#3ddc84;">${title}</h2><p style="margin:0 0 10px;font-size:13px;line-height:1.6;color:#c9d8d1;">${body}</p>${missing.map((d) => `<p style="margin:0 0 6px;font-size:13px;color:#c9d8d1;">&#10003;&nbsp; ${escapeHtml(d)}</p>`).join('')}</div>`
    text = [title, body, ...missing.map((d) => `- ${d}`), '']
  }
  return {
    subject: `You're hired at ${BRAND} — set your password`,
    html: buildHiredHtml({ name, email, tempPassword, link, extra }),
    plain: buildHiredText({ name, email, tempPassword, link, extra: text }),
  }
}
export async function sendStaffLoginEmail(input) {
  return sendEmail({ to: input.email, toName: input.name || undefined, ...buildStaffLogin(input) })
}

// ── Rejected ─────────────────────────────────────────────────────────────────

function buildRejectedHtml({ name, reason, note }) {
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'
  return `<!doctype html>
<html><body style="margin:0;background:#f5faf8;font-family:Arial,Helvetica,sans-serif;color:#2c4a3e;">
<div style="max-width:520px;margin:0 auto;padding:32px 16px;">
<div style="background:#fff;border:1px solid #e8f5f0;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 4px;font-size:20px;">Application update</h1>
<p style="margin:0 0 20px;color:#6b7c75;font-size:13px;">${greeting}</p>
<p style="margin:0 0 16px;font-size:14px;">Thank you for your interest in joining ${BRAND}. After reviewing your application, we've decided not to move forward at this time.</p>
<table style="width:100%;border-collapse:collapse;margin:0 0 20px;">
<tr><td style="padding:10px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px 10px ${note ? '0 0' : '10px 10px'};font-size:12px;color:#991b1b;">Reason</td></tr>
<tr><td style="padding:0 14px 14px;background:#fef2f2;border:1px solid #fecaca;border-top:none;border-radius:${note ? '0 0 0 0' : '0 0 10px 10px'};font-size:14px;font-weight:700;color:#7f1d1d;">${escapeHtml(reason)}</td></tr>
${note ? `<tr><td style="padding:10px 14px 0;background:#fef2f2;border-left:1px solid #fecaca;border-right:1px solid #fecaca;font-size:12px;color:#991b1b;">Additional details</td></tr>
<tr><td style="padding:0 14px 14px;background:#fef2f2;border:1px solid #fecaca;border-top:none;border-radius:0 0 10px 10px;font-size:13px;color:#7f1d1d;">${escapeHtml(note)}</td></tr>` : ''}
</table>
<p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#4a6b5d;">We appreciate the time you put into your application and encourage you to apply again in the future.</p>
<p style="margin:18px 0 0;color:#9aab9f;font-size:11px;">If you weren't expecting this email, you can ignore it.</p>
</div></div></body></html>`
}
function buildRejectedText({ name, reason, note }) {
  return [
    name ? `Hi ${name},` : 'Hi,', '',
    `Thank you for your interest in joining ${BRAND}. After reviewing your application, we've decided not to move forward at this time.`, '',
    `Reason: ${reason}`, note ? `Additional details: ${note}` : null, '',
    'We appreciate the time you put into your application and encourage you to apply again in the future.',
  ].filter(Boolean).join('\n')
}
export async function sendRejectedEmail({ email, name, reason, note }) {
  return sendEmail({
    to: email, toName: name || undefined,
    subject: `Update on your ${BRAND} application`,
    html: buildRejectedHtml({ name, reason, note }),
    plain: buildRejectedText({ name, reason, note }),
  })
}

// ── ID card ──────────────────────────────────────────────────────────────────

function buildIdCardHtml({ name }) {
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'
  return `<!doctype html>
<html><body style="margin:0;background:#f5faf8;font-family:Arial,Helvetica,sans-serif;color:#2c4a3e;">
<div style="max-width:520px;margin:0 auto;padding:32px 16px;">
<div style="background:#fff;border:1px solid #e8f5f0;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 4px;font-size:20px;">Your staff ID card</h1>
<p style="margin:0 0 20px;color:#6b7c75;font-size:13px;">${greeting}</p>
<p style="margin:0 0 16px;font-size:14px;">Attached is a copy of your ${BRAND} staff ID card as a PDF. Keep it handy — you can print it or show it on your phone to check in and out at the branch.</p>
<p style="margin:18px 0 0;color:#9aab9f;font-size:11px;">If you weren't expecting this email, contact your branch owner.</p>
</div></div></body></html>`
}
function buildIdCardText({ name }) {
  return [
    name ? `Hi ${name},` : 'Hi,', '',
    `Attached is a copy of your ${BRAND} staff ID card as a PDF.`, '',
    "If you weren't expecting this email, contact your branch owner.",
  ].join('\n')
}
export async function sendIdCardEmail({ email, name, pdfBase64, fileName }) {
  return sendEmail({
    to: email, toName: name || undefined,
    subject: `Your ${BRAND} staff ID card`,
    html: buildIdCardHtml({ name }),
    plain: buildIdCardText({ name }),
    attachments: [{ name: fileName || 'ID_Card.pdf', content: pdfBase64 }],
  })
}
