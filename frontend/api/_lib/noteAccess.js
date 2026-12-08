// Authorization + audit helpers for the SOAP-note routes. Every decision here
// is made from the verified session, never from a query-string patient or
// email the browser supplies.
import { SOAP_FIELDS, decryptField, encryptField, isEncrypted, contentHash, addendumHash } from './soapCrypto.js'
import { NOT_A_REAL_BOOKING } from './pricing.js'

// Employee (therapist) record for a signed-in user, matched on login email.
export async function employeeFor(db, user) {
  return db.collection('employees').findOne({ email: String(user.email).toLowerCase() })
}

// A therapist is assigned to a patient when they have an appointment with
// them — the same link used everywhere else in the app.
export async function isAssigned(db, employeeId, patientId) {
  // An unpaid or abandoned online hold does not make a therapist "assigned" to a patient.
  if (await db.collection('appointments').findOne({ employee_id: employeeId, patient_id: patientId, payment_state: { $nin: NOT_A_REAL_BOOKING } }, { projection: { _id: 1 } })) return true
  // A patient the therapist added themselves has an active assignment before the first session is booked.
  return Boolean(await db.collection('patient_assign').findOne({ employee_id: employeeId, patient_id: patientId, status: 'active' }, { projection: { _id: 1 } }))
}

// A guardian's patient records (matched on the account email, like the rest of the app).
export async function guardianPatientIds(db, email) {
  const rows = await db.collection('patients').find({ email: String(email).toLowerCase() }, { projection: { _id: 1 } }).toArray()
  return rows.map((r) => r._id)
}

// Insert-only audit trail, kept in ONE collection: `auditlogs`. It holds both the readable line the Super Admin
// "Audit Logs" page shows (user, action, IP address, description, time) and the detail behind it (role, patient, note,
// extra details). There is deliberately no update or delete path in the app.
// Plain-English wording for each action. The description never contains note text or patient names, only the kind of
// action and the note id.
const AUDIT_WORDS = {
  session_idle_logout: 'was signed out for being inactive',
  account_email_changed: 'changed their sign-in email', account_email_change_requested: 'asked to change their sign-in email', profile_updated: 'updated their profile', booking_cancelled_by_guardian: 'cancelled a booking request',
  create: 'created a session note', view: 'viewed a session note', edit: 'saved a draft of a session note',
  sign: 'signed a session note', sign_failed: 'entered a wrong password while signing a note',
  sign_locked: 'was locked out of signing for 15 minutes after 5 wrong passwords', addendum: 'added an addendum to a signed note',
  reschedule_requested: 'asked to reschedule an appointment', reschedule_email_sent: 'emailed a reschedule request', reschedule_opened: 'opened a reschedule request', reschedule_completed: 'chose a new appointment time', reschedule_cancelled: 'cancelled a reschedule request', reschedule_expired: 'let a reschedule request expire', reschedule_reminder: 'was reminded about a reschedule request', reschedule_appointment_cancelled: 'cancelled an appointment after an expired reschedule request',
  share: 'shared a note with the guardian', unshare: 'stopped sharing a note', share_email_sent: 'emailed the guardian about a shared note', share_email_failed: 'tried to email the guardian about a shared note, but it did not send', share_email_resend: 'resent the shared-note email', share_addendum: 'shared an addendum with the guardian', guardian_view: 'opened a shared note', share_link_denied: 'used an expired or revoked note link', note_sharing_setting: 'changed the clinic setting for clinical content in email', void: 'voided a note',
  export: 'exported a note as PDF', print: 'printed a note', voice_log_exported: 'downloaded a voice log',
  soap_voice_used: 'used voice dictation in a note', denied: 'was denied access to session notes',
}

// `description` lets a caller supply its own, more specific sentence. Throws if the row cannot be written, so an action
// that must be logged is never completed without its record.
export async function audit(db, { user, role, action, patientId = null, noteId = null, ip = null, meta = null, description = null }) {
  const who = role || user?.role || null
  const attempted = action === 'denied' && meta?.attempted ? ` (tried: ${meta.attempted})` : ''
  const text = description || `${who || 'User'} ${AUDIT_WORDS[action] || action}${noteId ? ` [note ${String(noteId)}]` : ''}${attempted}`
  try {
    await db.collection('auditlogs').insertOne({
      user_id: user?._id || null, action, ip_address: String(ip || 'unknown'), description: text, created_at: new Date(),
      ...(who ? { role: who } : {}), ...(patientId ? { patient_id: patientId } : {}), ...(noteId ? { note_id: noteId } : {}), ...(meta ? { meta } : {}),
    })
  } catch (err) {
    console.error('auditlogs insert failed:', err.message)
    throw Object.assign(new Error('Could not record this action in the audit log, so it was not completed.'), { status: 500 })
  }
}

export async function viewedRecently(db, userId, noteId, ms = 10 * 60 * 1000) {
  return Boolean(await db.collection('auditlogs').findOne({ user_id: userId, note_id: noteId, action: 'view', created_at: { $gte: new Date(Date.now() - ms) } }, { projection: { _id: 1 } }))
}

// The drawn signature is stored encrypted (same AES-256-GCM, bound to the note id).
// Older notes hold it as a plain data URL until the migration script runs, so both are read.
export const sealSignature = (dataUrl, noteId) => (dataUrl ? encryptField(dataUrl, String(noteId), 'signature_image') : null)
export function readSignature(n) {
  if (!n?.signature_image) return null
  if (!isEncrypted(n.signature_image)) return n.signature_image
  try { return decryptField(n.signature_image, String(n._id), 'signature_image') } catch { return null }
}

// Decrypts the four SOAP fields of a stored note.
export function decryptSoap(n) {
  const id = String(n._id)
  const out = {}
  for (const f of SOAP_FIELDS) out[f] = decryptField(n[f], id, f) ?? ''
  return out
}

// Compares the stored SHA-256 with the decrypted text. Drafts and rows that
// pre-date hashing report 'unverified' rather than 'ok'.
export function integrityOf(n, fields) {
  if (!n.content_hash) return 'unverified'
  return contentHash(fields) === n.content_hash ? 'ok' : 'mismatch'
}

export function decryptAddendum(a) {
  const id = String(a._id)
  const text = decryptField(a.addendum_text, id, 'addendum_text') ?? ''
  const reason = decryptField(a.addendum_reason, id, 'addendum_reason') ?? ''
  const integrity = a.content_hash ? (addendumHash({ reason, text }) === a.content_hash ? 'ok' : 'mismatch') : 'unverified'
  return { id, reason, text, signedAt: a.signed_at, signedByName: a.employee_name || null, integrity }
}

// What the therapist's list shows: status and sharing, never the note text.
export function noteMeta(n, extra = {}) {
  return {
    id: String(n._id),
    patientId: String(n.patient_id),
    patientName: n.patient_name,
    diagnosis: n.diagnosis,
    date: n.session_date,
    status: n.status,
    voided: !!n.voided,
    signedAt: n.signed_at,
    createdAt: n.created_at,
    version: n.version || 1,
    domain: n.title,
    voiceUsed: !!n.voice_used,
    voiceLogCount: n.voice_log_count || 0,
    ...extra,
  }
}

export const SECTION_LABEL = { subjective: 'Subjective', objective: 'Objective', assessment: 'Assessment', plan: 'Plan' }

// What a guardian may receive for ONE shared note. Only the sections the therapist ticked are copied into `sections`;
// anything else (and the share's own secrets, like the link hash) is never part of the result.
export function guardianNoteView(note, fields, share, addenda = []) {
  const sections = {}
  for (const k of share.sections || []) if (SOAP_FIELDS.includes(k)) sections[k] = fields[k]
  return {
    id: String(note._id), date: note.session_date, therapistName: note.employee_name, patientName: note.patient_name,
    domain: share.domain || null, summary: share.summary || '', sections, sharedAt: share.shared_at,
    signature: { image: readSignature(note), signedBy: note.signed_by_name || note.employee_name || null, signedAt: note.signed_at || null },
    addenda: addenda.map((a) => { const d = decryptAddendum(a); return { id: d.id, reason: d.reason, text: d.text, signedAt: d.signedAt, signedBy: d.signedByName, signatureImage: readSignature(a) } }),
  }
}
