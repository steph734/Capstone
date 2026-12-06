// The "a new session note is available" email, in two modes the therapist chooses per share:
//   link  -> no clinical text at all: a button that opens the note in TherapyPro after the guardian signs in (7 days)
//   text  -> the sections the therapist ticked are in the body (only when the clinic allows clinical content in email)
// The link token is random, single-purpose and stored only as a SHA-256 hash. Opening it still needs a sign in as that guardian.
import { createHash, randomBytes } from 'node:crypto'
import { sendEmail } from './brevo.js'

const BRAND = 'TherapyPro'
export const LINK_DAYS = 7
export const FOOTER = 'You get this email because your therapist shared a note with you. Do not forward it. Brickpath Therapy Center, Davao City.'
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const LABEL = { subjective: 'Subjective', objective: 'Objective', assessment: 'Assessment', plan: 'Plan' }
const ORDER = ['subjective', 'objective', 'assessment', 'plan']

export const newLinkToken = () => randomBytes(32).toString('hex')
export const hashToken = (t) => createHash('sha256').update(String(t || '')).digest('hex')
export const linkExpiry = (now = new Date()) => new Date(now.getTime() + LINK_DAYS * 86400000)

const longDate = (iso) => {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
const firstWord = (s) => String(s || '').trim().split(/\s+/)[0] || ''

// Pure: the subject, html and plain text for one email. `sections` is { subjective: '...', ... } and is used only in text mode.
export function buildShareEmail({ mode, guardianName, patientName, therapistName, sessionDate, summary, sections = {}, link }) {
  const patientFirst = firstWord(patientName)
  const greet = guardianName ? `Hi ${firstWord(guardianName)},` : 'Hi,'
  const therapist = String(therapistName || 'Your therapist').trim()
  const when = sessionDate ? ` (${longDate(sessionDate)})` : ''
  const line = `${therapist} shared a session note for ${patientName || 'your child'}${when}.`
  const signed = `Signed by ${therapist}, Therapist`
  const subject = `A new session note is available for ${patientFirst || 'your child'}`
  const keys = mode === 'text' ? ORDER.filter((k) => sections[k] != null && String(sections[k]).trim()) : []
  const box = summary ? `<div style="margin:16px 0;padding:14px 16px;border:1px solid #cfe6dc;border-radius:12px;background:#f1f9f5;font-size:15px;line-height:1.5;"><strong>Summary:</strong> ${esc(summary)}</div>` : ''
  const body = mode === 'text'
    ? `${keys.map((k) => `<p style="margin:14px 0 0;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">${LABEL[k]}</p><p style="margin:2px 0 0;font-size:15px;line-height:1.5;white-space:pre-wrap;">${esc(sections[k])}</p>`).join('')}<p style="margin:16px 0 0;font-size:13px;color:#5f7a70;">Only the sections your therapist shared are included.</p>`
    : `<p style="margin:18px 0 8px;"><a href="${esc(link)}" style="display:inline-block;padding:16px 28px;border-radius:12px;background:#234B3F;color:#ffffff;font-weight:700;font-size:16px;text-decoration:none;">Read the note in ${BRAND}</a></p><p style="margin:0;font-size:13px;color:#5f7a70;">For privacy, the note opens after you sign in. The link works for ${LINK_DAYS} days.</p>`
  const html = `<!doctype html><html><body style="margin:0;background:#eaeeec;font-family:Inter,Arial,Helvetica,sans-serif;color:#1b3a30;">
<div style="max-width:560px;margin:0 auto;padding:24px 12px;"><div style="background:#fff;border-radius:20px;padding:28px;">
<h1 style="margin:0 0 16px;font-size:22px;color:#234B3F;">${BRAND}</h1>
<p style="margin:0 0 12px;font-size:16px;">${esc(greet)}</p>
<p style="margin:0;font-size:16px;line-height:1.5;">${esc(line)}</p>
${box}
<p style="margin:8px 0 0;font-size:14px;color:#3d5a50;">${esc(signed)}</p>
${body}
<hr style="border:0;border-top:1px solid #dde7e2;margin:24px 0 12px;"><p style="margin:0;font-size:12px;color:#8da39a;line-height:1.5;">${esc(FOOTER)}</p>
</div></div></body></html>`
  const plain = [greet, '', line, summary ? `Summary: ${summary}` : '', signed, '',
    mode === 'text' ? [...keys.map((k) => `${LABEL[k].toUpperCase()}\n${sections[k]}`), 'Only the sections your therapist shared are included.'].join('\n\n') : `Read the note in ${BRAND}: ${link}\nFor privacy, the note opens after you sign in. The link works for ${LINK_DAYS} days.`,
    '', FOOTER].filter((x, i) => x !== '' || i > 0).join('\n')
  return { subject, html, plain }
}

// Sends with up to 3 tries (short pauses) so one network blip does not lose the email. Returns { ok, attempts, error }.
export async function sendShareEmail(payload, { to, toName }, send = sendEmail, pauses = [400, 1500]) {
  const mail = buildShareEmail(payload)
  let lastError = ''
  for (let i = 0; i <= pauses.length; i += 1) {
    try { await send({ to, toName: toName || undefined, ...mail }); return { ok: true, attempts: i + 1 } } catch (err) { lastError = err?.message || 'send failed' }
    if (i < pauses.length) await new Promise((r) => setTimeout(r, pauses[i]))
  }
  return { ok: false, attempts: pauses.length + 1, error: lastError }
}

// Kept for older callers: a plain "a new note is available" notice with no content.
export async function sendNoteSharedEmail(p = {}) {
  const r = await sendShareEmail({ mode: 'link', guardianName: p.guardianName, patientName: p.patientName, therapistName: p.therapistName, link: p.link || 'https://therapypro.app/notes' }, { to: p.email, toName: p.guardianName })
  if (!r.ok) throw new Error(r.error)
  return r
}
