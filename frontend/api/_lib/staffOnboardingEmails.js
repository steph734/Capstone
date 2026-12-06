// Emails for the "new hire uploads their own documents" flow (see staffOnboarding.js).
// None of these ever contains a password: the hire signs in with a one-time link and chooses their own.
import { sendEmail } from './brevo.js'

const BRAND = 'TherapyPro'
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const when = (d) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })

function shell(title, inner) {
  return `<!doctype html>
<html><body style="margin:0;background:#f3f8f6;font-family:Arial,Helvetica,sans-serif;color:#1f3d33;">
<div style="max-width:520px;margin:0 auto;padding:32px 16px;">
<div style="background:#fff;border:1px solid #e1eee8;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 16px;font-size:20px;color:#1d4a3c;">${esc(title)}</h1>
${inner}
<p style="margin:22px 0 0;color:#8aa197;font-size:11px;">If you weren't expecting this email, you can ignore it.</p>
</div></div></body></html>`
}
const button = (href, label) => `<p style="margin:22px 0;text-align:center;"><a href="${esc(href)}" style="display:inline-block;background:#1d4a3c;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 26px;border-radius:10px;">${esc(label)}</a></p>`
const p = (html) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${html}</p>`

// To the new hire: their login email + a temporary password (48 h, must be changed on first sign-in), and a one-time
// sign-in link as a shortcut. `tempPassword` is null when they already chose their own password (link only).
export function sendStaffInviteEmail({ email, name, tempPassword, loginUrl, link, expiresAt, ownerName, branchName, role }) {
  const greet = name ? `Hi ${esc(name)},` : 'Hi,'
  const from = [ownerName, branchName].filter(Boolean).join(' at ')
  const exp = esc(when(expiresAt))
  const creds = `<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:0;margin:0 0 22px;background:#102820;border:1px solid #1f3b2e;border-radius:12px;">
<tr><td style="padding:14px 16px 0;font-size:11px;color:#8fa89c;">Login email</td></tr>
<tr><td style="padding:2px 16px 12px;font-size:15px;font-weight:700;color:#5fd8a0;">${esc(email)}</td></tr>
${tempPassword ? `<tr><td style="padding:0 16px;font-size:11px;color:#8fa89c;border-top:1px solid #1f3b2e;padding-top:12px;">Temporary password</td></tr>
<tr><td style="padding:2px 16px 14px;font-size:17px;font-weight:700;letter-spacing:.5px;color:#f2faf6;font-family:Consolas,Menlo,monospace;">${esc(tempPassword)}</td></tr>` : ''}
</table>`
  const html = `<!doctype html>
<html><body style="margin:0;background:#05100b;font-family:Arial,Helvetica,sans-serif;color:#e7f3ee;">
<div style="max-width:480px;margin:0 auto;padding:32px 16px;">
<div style="background:#0d1a14;border:1px solid #1c2e26;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 4px;font-size:20px;color:#3ddc84;">Welcome to ${BRAND}</h1>
<p style="margin:0 0 18px;color:#c9d8d1;font-size:13px;">${greet}</p>
<p style="margin:0 0 20px;font-size:14px;font-weight:700;color:#f2faf6;line-height:1.5;">${from ? esc(from) : 'Your clinic'} added you as ${esc(role || 'a team member')}. ${tempPassword ? "Here's your temporary login:" : 'Sign in with your email and the password you chose:'}</p>
${creds}
<p style="margin:0 0 22px;text-align:center;"><a href="${esc(link)}" style="display:inline-block;background:#22c55e;color:#062412;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">Sign in and upload documents</a></p>
<p style="margin:0 0 10px;font-size:13px;line-height:1.6;color:#c9d8d1;">After signing in you will set a new password, then upload 4 documents: your PTR, PRC license, diploma or certificate, and a valid ID.</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:#8fa89c;">${tempPassword ? `The temporary password and the button above stop working on ${exp}. You can also sign in at <a href="${esc(loginUrl)}" style="color:#5fd8a0;">${esc(loginUrl)}</a>.` : `The button above works once and expires on ${exp}.`} If you weren't expecting this email, contact your clinic owner.</p>
</div></div></body></html>`
  const plain = [
    name ? `Hi ${name},` : 'Hi,', '',
    `${from || 'Your clinic'} added you as ${role || 'a team member'}.`, '',
    `Login email: ${email}`,
    tempPassword ? `Temporary password: ${tempPassword}` : null, '',
    `Sign in: ${loginUrl}`,
    `Or use this one-time link: ${link}`, '',
    'After signing in you will set a new password, then upload your PTR, PRC license, diploma or certificate, and a valid ID.',
    `${tempPassword ? 'The temporary password and the link stop' : 'The link stops'} working on ${when(expiresAt)}.`,
  ].filter((l) => l !== null).join('\n')
  return sendEmail({ to: email, toName: name || undefined, subject: `Your ${BRAND} login — set up your account`, html, plain })
}

// To the hire: the Owner wants a new copy of one document.
export function sendReuploadRequestEmail({ email, name, docLabel, reason, signInUrl }) {
  const first = String(name || '').split(' ')[0]
  const html = shell('Please upload a new file', [
    p(`Hi ${esc(first) || 'there'},`),
    p(`The clinic owner checked your documents and needs a new upload of your <strong>${esc(docLabel)}</strong>.`),
    reason ? p(`<span style="display:block;background:#fff6ea;border:1px solid #f6dcb6;border-radius:10px;padding:12px 14px;color:#8a4b0f;">${esc(reason)}</span>`) : '',
    p('Sign in with your email and the password you chose. The upload window opens for that file.'),
    button(signInUrl, 'Sign in'),
  ].join(''))
  const plain = [`Hi ${first || 'there'},`, '', `The clinic owner needs a new upload of your ${docLabel}.`, reason ? `Reason: ${reason}` : '', '', `Sign in: ${signInUrl}`].filter((l) => l !== null).join('\n')
  return sendEmail({ to: email, toName: name || undefined, subject: `New upload needed: ${docLabel}`, html, plain })
}

// To the Owner: all 4 documents arrived.
export function sendDocumentsReceivedEmail({ email, ownerName, staffName, link }) {
  const html = shell('All 4 documents received', [
    p(`Hi ${esc(String(ownerName || '').split(' ')[0]) || 'there'},`),
    p(`<strong>${esc(staffName)}</strong> uploaded all 4 documents. Check each file, then finish <em>Review &amp; add</em> to activate the account.`),
    button(link, 'Review documents'),
  ].join(''))
  const plain = [`${staffName} uploaded all 4 documents. Check each file, then finish Review & add.`, '', link].join('\n')
  return sendEmail({ to: email, toName: ownerName || undefined, subject: `${staffName} sent their documents`, html, plain })
}

// To the Owner: the hire's link expired and they asked for a new one.
export function sendNewLinkRequestedEmail({ email, ownerName, staffName, link }) {
  const html = shell('A new sign-in link was requested', [
    p(`<strong>${esc(staffName)}</strong> opened an expired sign-in link and asked for a new one.`),
    p('Open their record in Staff and choose <em>Resend login</em>.'),
    button(link, 'Open Staff'),
  ].join(''))
  return sendEmail({ to: email, toName: ownerName || undefined, subject: `${staffName} needs a new sign-in link`, html, plain: `${staffName} asked for a new sign-in link. Open Staff and choose Resend login: ${link}` })
}

// To the hire: the Owner finished step 4. No password, just where to sign in.
export function sendAccountReadyEmail({ email, name, link, oneTimeLink }) {
  const first = String(name || '').split(' ')[0]
  const html = shell('Your account is ready', [
    p(`Hi ${esc(first) || 'there'},`),
    p(`The clinic owner reviewed your documents and your ${BRAND} account is now active.`),
    button(oneTimeLink || link, oneTimeLink ? 'Sign in and set your password' : 'Sign in'),
    oneTimeLink ? p('<span style="color:#5d7a6e;font-size:13px;">This link works once and expires in 48 hours.</span>') : p('<span style="color:#5d7a6e;font-size:13px;">Use your email and the password you chose.</span>'),
  ].join(''))
  return sendEmail({ to: email, toName: name || undefined, subject: `Your ${BRAND} account is ready`, html, plain: `Your ${BRAND} account is active. Sign in: ${oneTimeLink || link}` })
}

// To the applicant: a gentle reminder to upload the documents that are still missing (sent at most once a day).
export function sendDocumentsReminderEmail({ email, name, missing, signInUrl }) {
  const first = String(name || '').split(' ')[0]
  const list = (missing || []).map((m) => `<li style="margin:2px 0;">${esc(m)}</li>`).join('')
  const html = shell('A quick reminder', [
    p(`Hi ${esc(first) || 'there'},`),
    p('The clinic is waiting for your documents before they can finish setting up your account.'),
    list ? `<ul style="margin:0 0 12px;padding-left:20px;font-size:14px;line-height:1.6;">${list}</ul>` : '',
    button(signInUrl, 'Sign in and upload'),
  ].join(''))
  const plain = [`Hi ${first || 'there'},`, '', 'The clinic is waiting for your documents.', ...(missing || []).map((m) => `- ${m}`), '', `Sign in: ${signInUrl}`].join('\n')
  return sendEmail({ to: email, toName: name || undefined, subject: 'Reminder: please upload your documents', html, plain })
}

// To the staff member: the owner changed the email on their account.
export function sendEmailChangedEmail({ email, name, newEmail, oldEmail, toNew }) {
  const first = String(name || '').split(' ')[0]
  const html = shell('Your email address was updated', [
    p(`Hi ${esc(first) || 'there'},`),
    p(toNew
      ? `The clinic owner set <strong>${esc(newEmail)}</strong> as the email for your ${BRAND} account. Use it the next time you sign in.`
      : `The clinic owner changed the email on your ${BRAND} account from <strong>${esc(oldEmail)}</strong> to <strong>${esc(newEmail)}</strong>.`),
    p('If this is not right, tell the clinic owner right away.'),
  ].join(''))
  const plain = `Hi ${first || 'there'},\n\nThe email on your ${BRAND} account is now ${newEmail}. If this is not right, tell the clinic owner.`
  return sendEmail({ to: email, toName: name || undefined, subject: `Your ${BRAND} email was updated`, html, plain })
}
