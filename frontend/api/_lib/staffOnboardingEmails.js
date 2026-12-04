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

// To the new hire: one-time sign-in link (48 h). No password.
export function sendStaffInviteEmail({ email, name, link, expiresAt, ownerName, branchName, role }) {
  const first = String(name || '').split(' ')[0]
  const from = [ownerName, branchName].filter(Boolean).join(' at ')
  const html = shell(`Welcome to ${BRAND}`, [
    p(`Hi ${esc(first) || 'there'},`),
    p(`${from ? esc(from) : 'Your clinic'} added you as <strong>${esc(role || 'a team member')}</strong>. To finish, sign in, choose your own password and upload 4 documents: your PTR, PRC license, diploma or certificate, and a valid ID.`),
    button(link, 'Sign in and upload documents'),
    p(`<span style="color:#5d7a6e;font-size:13px;">This link works once and expires on ${esc(when(expiresAt))}. If it has expired, open it anyway and ask for a new one.</span>`),
  ].join(''))
  const plain = [
    `Hi ${first || 'there'},`, '',
    `${from || 'Your clinic'} added you as ${role || 'a team member'}. Sign in, choose your own password and upload your PTR, PRC license, diploma or certificate, and a valid ID.`, '',
    `Sign in: ${link}`, '',
    `This link works once and expires on ${when(expiresAt)}.`,
  ].join('\n')
  return sendEmail({ to: email, toName: name || undefined, subject: `Set up your ${BRAND} account`, html, plain })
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
