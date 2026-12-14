// The email a guardian gets when a therapist recommends another session. No payment details, diagnoses or clinical notes.
import { esc } from './sessionRecommendations.js'

export const WITHIN_LABEL = { '1w': 'Book within 1 week', '2w': 'Book within 2 weeks', '1m': 'Book within 1 month' }

export function recommendationSubject({ therapistName, firstName }) {
  return `${therapistName} recommends another session for ${firstName}`
}

export function recommendationEmail({ guardianName, therapistName, firstName, message, serviceLabel, mode, durationMinutes, bookWithin, branchLine, url }) {
  const within = WITHIN_LABEL[bookWithin] || ''
  const greet = guardianName ? `Hello ${esc(String(guardianName).split(/\s+/)[0])},` : 'Hello,'
  const chips = [esc(serviceLabel), esc(mode), `${Number(durationMinutes)} min`, within && esc(within)].filter(Boolean)
  const html = `<!doctype html><html><body style="margin:0;background:#e9eeec;font-family:Arial,Helvetica,sans-serif;color:#1e3a31;">
<div style="max-width:560px;margin:0 auto;padding:28px 14px;"><div style="background:#fff;border:1px solid #dfe8e4;border-radius:22px;padding:28px;">
<div style="font-size:20px;font-weight:800;color:#234b3f;margin-bottom:18px;">TherapyPro</div>
<h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#14302a;">A new session is recommended for ${esc(firstName)}</h1>
<p style="margin:0 0 6px;font-size:15px;">${greet}</p>
<p style="margin:0 0 18px;font-size:15px;line-height:1.55;white-space:pre-wrap;">${esc(message)}</p>
<div style="background:#f0f7f4;border:1px solid #e0ece6;border-radius:14px;padding:16px;margin:0 0 18px;">
<div style="font-weight:800;font-size:15px;margin-bottom:8px;">Recommended session <span style="float:right;font-size:12px;background:#dcede5;border-radius:999px;padding:3px 10px;">From ${esc(therapistName)}</span></div>
<div style="font-size:14px;font-weight:700;color:#3c6a5a;">${chips.join(' &nbsp;·&nbsp; ')}</div>
${branchLine ? `<div style="font-size:13px;color:#6b7c75;margin-top:8px;">${esc(branchLine)}</div>` : ''}
</div>
<a href="${esc(url)}" style="display:block;text-align:center;background:#234b3f;color:#fff;text-decoration:none;font-weight:800;padding:16px;border-radius:999px;font-size:16px;">Book recommended session</a>
<p style="margin:12px 0 18px;text-align:center;font-size:13px;color:#6b7c75;">You pick the date and time, then pay with GCash or Maya.</p>
<hr style="border:none;border-top:1px solid #e3ede8;margin:0 0 14px;">
<p style="margin:0;font-size:12px;line-height:1.5;color:#6b7c75;">You received this because ${esc(firstName)} is a patient${branchLine ? ` at ${esc(String(branchLine).split(' · ').pop())}` : ''}. If you do not want another session, you can ignore this email. We will never ask for your password or card details by email.</p>
</div></div></body></html>`
  const plain = `${greet}\n\n${message}\n\nRecommended session: ${[serviceLabel, mode, `${durationMinutes} min`, within].filter(Boolean).join(' | ')}${branchLine ? `\n${branchLine}` : ''}\nFrom ${therapistName}\n\nBook recommended session: ${url}\nYou pick the date and time, then pay with GCash or Maya.\n\nIf you do not want another session, you can ignore this email. We will never ask for your password or card details by email.`
  return { html, plain }
}
