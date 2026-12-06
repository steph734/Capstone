// /api/notes/:id[/:action] — open, edit-draft, sign, addendum, void, share,
// unshare, audit (export/print) and history for ONE note.
//
//   GET    /api/notes/:id                 open (decrypt, verify hash, audit "view")
//   PATCH  /api/notes/:id                 edit a DRAFT (new version)
//   POST   /api/notes/:id/sign            sign a draft (password re-entry)
//   POST   /api/notes/:id/addendum        correct a signed note (reason + password)
//   POST   /api/notes/:id/void            void instead of deleting (reason)
//   POST   /api/notes/:id/share           share chosen sections with the guardian
//   POST   /api/notes/:id/unshare
//   POST   /api/notes/:id/resend          send the shared-note email again (new link, old one stops working)
//   GET    /api/notes/:id/share-info      guardian email on file, clinic email setting, current share (author only)
//   POST   /api/notes/:id/share-addendum  let the guardian see one addendum (needs an active share)
//   POST   /api/notes/:id/audit           record an export / print
//   GET    /api/notes/:id/history         audit trail + versions
//
// Access is decided from the verified session and the patient assignment:
//   Therapist -> must have an appointment with the patient (else 403)
//   Guardian  -> only signed, un-voided notes actively shared, only the shared sections
//   Owner     -> full text only with a stated reason, which is logged
// There is no hard delete anywhere in this file.
import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { checkSigningPassword } from '../passwordCheck.js'
import { tooManyRequests } from '../rateLimit.js'
import { SOAP_FIELDS, encryptField, decryptField, contentHash, addendumHash, validateSoap, validateReason, cleanText } from '../soapCrypto.js'
import { employeeFor, isAssigned, guardianPatientIds, audit, decryptSoap, integrityOf, decryptAddendum, sealSignature, readSignature, SECTION_LABEL, guardianNoteView } from '../noteAccess.js'
import { activeCoverShare, finishCoverSign, markCoverWriting } from '../coverShares.js'
import { sendShareEmail, newLinkToken, hashToken, linkExpiry } from '../noteEmailShared.js'
import { appBase } from '../staffOnboarding.js'
import { homeNoteSignBlock } from '../homeSetDrafts.js'
import { SIGNATURE_RE } from './notes-create.js'

const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra })
const now0 = () => new Date()
const CLINIC = 'clinic'
const allowClinicalEmail = async (db) => (await db.collection('clinic_settings').findOne({ _id: CLINIC }, { projection: { allow_clinical_email: 1 } }))?.allow_clinical_email === true
const EMAIL_MODES = ['none', 'link', 'text']

export default async function handler(req, res) {
  const id = req.params?.id
  const action = req.params?.action || ''
  if (!ObjectId.isValid(id)) return fail(res, 400, 'Invalid note id.')
  const known = { '': ['GET', 'PATCH'], sign: ['POST'], addendum: ['POST'], void: ['POST'], share: ['POST'], unshare: ['POST'], resend: ['POST'], 'share-info': ['GET'], 'share-addendum': ['POST'], audit: ['POST'], history: ['GET'] }
  if (!known[action]) return fail(res, 404, 'Not found.')
  if (!known[action].includes(req.method)) { res.setHeader('Allow', known[action].join(', ')); return fail(res, 405, 'Method not allowed') }

  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Therapist', 'Owner', 'Patient'], auditDenied: true })
    if (!ctx) return
    const { db, user, ip } = ctx
    const _id = new ObjectId(id)
    const note = await db.collection('therapy_notes').findOne({ _id, addendum_to: null })
    if (!note) return fail(res, 404, 'Note not found.')
    const body = req.body || {}
    const role = user.role

    // ── Who may touch this note ─────────────────────────────────────────
    let employee = null
    let cover = null // the active share that lets a covering therapist work on this note
    if (role === 'Therapist') {
      employee = await employeeFor(db, user)
      if (employee && !(await isAssigned(db, employee._id, note.patient_id))) {
        const sh = await activeCoverShare(db, employee._id, note.patient_id)
        const mine = sh && ((sh.note_id && String(sh.note_id) === String(_id)) || String(note.cover_share_id) === String(sh._id))
        const allowed = (req.method === 'GET' && action === '') || req.method === 'PATCH' || action === 'sign'
        if (mine && allowed) cover = sh
      }
      if (!employee || (!cover && !(await isAssigned(db, employee._id, note.patient_id)))) {
        await audit(db, { user, action: 'denied', patientId: note.patient_id, noteId: _id, ip, meta: { attempted: action || req.method } })
        return fail(res, 403, 'You are not assigned to this patient.')
      }
    } else if (role === 'Owner') {
      // Owners can read, with a reason, and see the history; nothing else.
      if (!(req.method === 'GET' && (action === '' || action === 'history'))) {
        await audit(db, { user, action: 'denied', patientId: note.patient_id, noteId: _id, ip, meta: { attempted: `${req.method} ${action || 'note'}` } })
        return fail(res, 403, 'Owners can only view notes.')
      }
    } else if (role === 'Patient') {
      if (!(req.method === 'GET' && action === '')) {
        await audit(db, { user, action: 'denied', patientId: note.patient_id, noteId: _id, ip, meta: { attempted: `${req.method} ${action || 'note'}` } })
        return fail(res, 403, 'You can only read notes shared with you.')
      }
    }
    // A covering therapist may edit and sign only while the share is active and allows writing; the owner is locked out of a draft that is shared for writing.
    const coverCanWrite = Boolean(cover) && cover.access === 'write_sign'
    let ownerLocked = false
    if (employee && !cover && note.status === 'draft') {
      const live = await db.collection('note_cover_shares').findOne({ note_id: _id, access: 'write_sign', status: { $in: ['pending', 'accepted'] }, ends_at: { $gt: new Date() } })
      ownerLocked = Boolean(live) && String(live.cover_id) !== String(employee._id)
    }
    const isAuthor = employee && ((String(note.employee_id) === String(employee._id) && !ownerLocked) || coverCanWrite)
    // Only the author may edit, sign, add an addendum or void. Anyone else is refused AND the attempt is logged.
    const needAuthor = () => {
      if (isAuthor) return null
      audit(db, { user, action: 'denied', patientId: note.patient_id, noteId: _id, ip, meta: { attempted: `${req.method} ${action || 'edit'}` } }).catch(() => {})
      return fail(res, 403, ownerLocked ? 'This note is shared with a covering therapist. Stop sharing to edit it yourself.' : 'Only the therapist who wrote this note can do that.')
    }

    // ── Open ─────────────────────────────────────────────────────────────
    if (req.method === 'GET' && action === '') {
      let reason = null
      if (role === 'Owner') {
        const r = validateReason(req.query.reason)
        if (r.error) return fail(res, 400, 'State why you need to open this note (at least 10 characters).', { reasonRequired: true })
        reason = r.value
      }
      let share = await db.collection('note_shares').findOne({ note_id: _id, revoked_at: null })
      if (role === 'Patient') {
        const mine = await guardianPatientIds(db, user.email)
        if (!mine.some((p) => String(p) === String(note.patient_id)) || note.status !== 'signed' || note.voided || !share) {
          return fail(res, 404, 'Note not found.')
        }
      }
      const fields = decryptSoap(note)
      const integrity = integrityOf(note, fields)
      if (cover) await db.collection('note_cover_log').insertOne({ share_id: cover._id, note_id: _id, patient_id: note.patient_id, actor_id: user._id, action: 'opened_note', meta: null, created_at: new Date() })
      await audit(db, { user, action: 'view', patientId: note.patient_id, noteId: _id, ip, meta: reason ? { reason } : integrity === 'mismatch' ? { integrity } : null })

      if (role === 'Patient') {
        // Opened from the email button: the link must still be valid (7 days, not replaced by a resend). The guardian can always read it from Notes.
        const t = String(req.query.t || '')
        if (t && !(share.link_token_hash && share.link_token_hash === hashToken(t) && share.link_expires_at && new Date(share.link_expires_at) > now0())) {
          await audit(db, { user, action: 'share_link_denied', patientId: note.patient_id, noteId: _id, ip })
          return fail(res, 410, 'This link has expired. Open Notes in TherapyPro to read the note.', { code: 'LINK_EXPIRED' })
        }
        const ids = Array.isArray(share.addendum_ids) ? share.addendum_ids : []
        const shared = ids.length ? await db.collection('therapy_notes').find({ _id: { $in: ids }, addendum_to: _id, status: 'signed', voided: { $ne: true } }).sort({ signed_at: 1 }).toArray() : []
        return res.status(200).json({ note: guardianNoteView(note, fields, share, shared) })
      }

      const addenda = await db.collection('therapy_notes').find({ addendum_to: _id }).sort({ signed_at: 1 }).toArray()
      return res.status(200).json({
        note: {
          id, patientId: String(note.patient_id), patientName: note.patient_name, diagnosis: note.diagnosis,
          date: note.session_date, status: note.status, version: note.version || 1,
          ...fields, integrity,
          signedAt: note.signed_at, signedByName: note.signed_at ? (note.signed_by_name || note.employee_name) : null,
          coveredFor: note.on_behalf_of ? await db.collection('employees').findOne({ _id: note.on_behalf_of }, { projection: { first_name: 1, last_name: 1 } }).then((e) => [e?.first_name, e?.last_name].filter(Boolean).join(' ') || null) : null,
          signatureImage: role === 'Therapist' ? readSignature(note) : null,
          voided: !!note.voided, voidReason: note.voided ? decryptField(note.void_reason, id, 'void_reason') : null, voidedAt: note.voided_at || null,
          share: share ? { sections: share.sections, summary: share.summary || '', domain: share.domain || null, sharedAt: share.shared_at, emailMode: share.email_mode || 'none', emailStatus: share.email_status || null, addendumIds: (share.addendum_ids || []).map(String) } : null,
          addenda: addenda.map(decryptAddendum),
          canEdit: role === 'Therapist' && Boolean(isAuthor) && note.status === 'draft',
          canManage: role === 'Therapist' && Boolean(isAuthor),
        },
      })
    }

    // ── History ──────────────────────────────────────────────────────────
    if (action === 'history') {
      const [logs, versions] = await Promise.all([
        db.collection('auditlogs').find({ note_id: _id }).sort({ created_at: -1 }).limit(200).toArray(),
        db.collection('soap_note_versions').find({ note_id: _id }, { projection: { version: 1, kind: 1, created_at: 1, created_by: 1, content_hash: 1 } }).sort({ version: -1 }).toArray(),
      ])
      const ids = [...new Set([...logs.map((l) => l.user_id), ...versions.map((v) => v.created_by)].filter(Boolean).map(String))]
      const people = ids.length ? await db.collection('users').find({ _id: { $in: ids.map((x) => new ObjectId(x)) } }, { projection: { full_name: 1 } }).toArray() : []
      const nameBy = new Map(people.map((p) => [String(p._id), p.full_name]))
      return res.status(200).json({
        history: logs.map((l) => ({ action: l.action, role: l.role, by: nameBy.get(String(l.user_id)) || 'Unknown', at: l.created_at, detail: l.meta?.reason || l.meta?.sections?.join(', ') || l.meta?.event || l.meta?.attempted || null })),
        versions: versions.map((v) => ({ version: v.version, kind: v.kind, at: v.created_at, by: nameBy.get(String(v.created_by)) || 'Unknown', hash: v.content_hash ? v.content_hash.slice(0, 12) : null })),
      })
    }

    // ── Everything below is therapist-only ───────────────────────────────
    const patientId = note.patient_id
    const now = new Date()
    const saveVersion = (kind, fields, hash, extra = {}) => db.collection('soap_note_versions').insertOne({
      note_id: _id, version: (note.version || 1) + (kind === 'void' ? 0 : 1), kind, ...fields, content_hash: hash, created_by: user._id, created_at: now, ...extra,
    })

    if (action === 'audit') {
      const event = String(body.event || '')
      if (!['export', 'print'].includes(event)) return fail(res, 400, 'Unknown event.')
      await audit(db, { user, action: event, patientId, noteId: _id, ip })
      return res.status(200).json({ ok: true })
    }

    if (req.method === 'PATCH') {
      const denied = needAuthor(); if (denied) return
      if (note.status !== 'draft' || note.voided) return fail(res, 409, 'Signed notes are read-only. Add an addendum instead.')
      // Never overwrite silently: if the client edited from an older version, another device changed this note since.
      if (body.baseVersion != null && Number(body.baseVersion) < (note.version || 1)) return fail(res, 409, 'This note was changed on another device. Close it and reopen it to see the latest version.', { code: 'VERSION_CONFLICT', version: note.version || 1 })
      const { errors, value } = validateSoap(body, { complete: false })
      if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted sections.', { fields: errors })
      const enc = Object.fromEntries(SOAP_FIELDS.map((f) => [f, value[f] ? encryptField(value[f], id, f) : null]))
      await db.collection('therapy_notes').updateOne({ _id }, { $set: { ...enc, version: (note.version || 1) + 1, updated_at: now } })
      await saveVersion('edit', enc, null)
      await audit(db, { user, action: 'edit', patientId, noteId: _id, ip })
      if (cover) await markCoverWriting(db, cover, { user, noteId: _id })
      return res.status(200).json({ ok: true, version: (note.version || 1) + 1 })
    }

    if (action === 'sign' || action === 'addendum') {
      if (await tooManyRequests(res, `sign:${user._id}`, { max: 20, windowMs: 15 * 60 * 1000, userId: user._id })) return
    }

    if (action === 'sign') {
      const denied = needAuthor(); if (denied) return
      if (note.status !== 'draft' || note.voided) return fail(res, 409, 'This note is already signed or voided.')
      const { errors, value } = validateSoap(body, { complete: true })
      if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted sections.', { fields: errors })
      const homeBlock = await homeNoteSignBlock(db, note, value) // a home practice note needs the caregiver report and every section reviewed
      if (homeBlock) return fail(res, 409, homeBlock)
      if (!SIGNATURE_RE.test(String(body.signatureImage || '')) || body.signatureImage.length > 600000) return fail(res, 400, 'Draw your signature to sign this note.', { fields: { signature: 'A signature is required.' } })
      // Wrong passwords are logged, and 5 of them lock signing for 15 minutes (see passwordCheck.js).
      const check = await checkSigningPassword(db, user, body.password, { ip, patientId, noteId: _id })
      if (!check.ok) return fail(res, check.locked ? 423 : 401, check.error, { locked: !!check.locked, fields: { password: check.error } })
      const enc = Object.fromEntries(SOAP_FIELDS.map((f) => [f, encryptField(value[f], id, f)]))
      const hash = contentHash(value)
      await db.collection('therapy_notes').updateOne({ _id }, { $set: { ...enc, status: 'signed', signature_image: sealSignature(body.signatureImage, id), signed_at: now, signed_by: employee._id, signed_by_name: [employee.first_name, employee.last_name].filter(Boolean).join(' '), ...(cover ? { on_behalf_of: cover.owner_id, cover_share_id: cover._id, author_employee_id: employee._id } : {}), content_hash: hash, version: (note.version || 1) + 1, updated_at: now } })
      await saveVersion('sign', enc, hash)
      await audit(db, { user, action: 'sign', patientId, noteId: _id, ip })
      if (cover) await finishCoverSign(db, cover, { user, employee, noteId: _id })
      return res.status(200).json({ ok: true, signedAt: now })
    }

    if (action === 'addendum') {
      const denied = needAuthor(); if (denied) return
      if (note.status !== 'signed' || note.voided) return fail(res, 409, 'Only a signed note can have an addendum.')
      const reason = validateReason(body.reason)
      if (reason.error) return fail(res, 400, reason.error, { fields: { reason: reason.error } })
      const textLen = String(body.text || '').trim().length
      if (textLen < 10 || textLen > 5000) return fail(res, 400, 'The addendum needs between 10 and 5000 characters.', { fields: { text: 'Write between 10 and 5000 characters.' } })
      // An addendum is signed like the note itself: a drawn signature AND the password.
      if (!SIGNATURE_RE.test(String(body.signatureImage || '')) || body.signatureImage.length > 600000) return fail(res, 400, 'Draw your signature to sign this addendum.', { fields: { signature: 'A signature is required.' } })
      const check = await checkSigningPassword(db, user, body.password, { ip, patientId, noteId: _id })
      if (!check.ok) return fail(res, check.locked ? 423 : 401, check.error, { locked: !!check.locked, fields: { password: check.error } })
      const text = cleanText(body.text)
      const aId = new ObjectId()
      const aid = String(aId)
      const hash = addendumHash({ reason: reason.value, text })
      await db.collection('therapy_notes').insertOne({
        _id: aId, NoteID: aid, appointment_id: null, employee_id: employee._id, employee_name: note.employee_name || null,
        patient_id: patientId, patient_name: note.patient_name, diagnosis: note.diagnosis, title: null,
        session_date: note.session_date, timezone: 'Asia/Manila',
        subjective: null, objective: null, assessment: null, plan: null,
        addendum_to: _id, addendum_reason: encryptField(reason.value, aid, 'addendum_reason'), addendum_text: encryptField(text, aid, 'addendum_text'),
        status: 'signed', signature_image: sealSignature(body.signatureImage, aid), signed_at: now, signed_by: employee._id, content_hash: hash,
        shared_with_guardian: false, shared_summary: null, shared_at: null, voided: false, version: 1, enc: 1,
        is_archived: false, archived_at: null, created_at: now, updated_at: now,
      })
      await db.collection('soap_note_versions').insertOne({ note_id: aId, version: 1, kind: 'addendum', addendum_to: _id, content_hash: hash, created_by: user._id, created_at: now })
      await audit(db, { user, action: 'addendum', patientId, noteId: _id, ip, meta: { reason: reason.value, addendumId: aid } })
      return res.status(201).json({ ok: true, addendum: decryptAddendum(await db.collection('therapy_notes').findOne({ _id: aId })) })
    }

    if (action === 'void') {
      const denied = needAuthor(); if (denied) return
      if (note.voided) return fail(res, 409, 'This note is already void.')
      const reason = validateReason(body.reason)
      if (reason.error) return fail(res, 400, reason.error, { fields: { reason: reason.error } })
      await db.collection('therapy_notes').updateOne({ _id }, { $set: { voided: true, void_reason: encryptField(reason.value, id, 'void_reason'), voided_at: now, voided_by: employee._id, shared_with_guardian: false, shared_summary: null, shared_at: null, updated_at: now } })
      await db.collection('note_shares').updateMany({ note_id: _id, revoked_at: null }, { $set: { revoked_at: now, revoked_by: user._id } })
      await saveVersion('void', {}, note.content_hash || null, { reason: encryptField(reason.value, id, 'version_reason') })
      await audit(db, { user, action: 'void', patientId, noteId: _id, ip, meta: { reason: reason.value } })
      return res.status(200).json({ ok: true })
    }

    // Sharing is the author's decision (signing and sharing are separate steps: a note must be signed and locked first).
    if (['share', 'unshare', 'resend', 'share-info', 'share-addendum'].includes(action)) {
      const denied = needAuthor(); if (denied) return
    }

    if (action === 'share-info') {
      const patient = await db.collection('patients').findOne({ _id: patientId }, { projection: { email: 1, guardian_first_name: 1, guardian_last_name: 1 } })
      const share = await db.collection('note_shares').findOne({ note_id: _id, revoked_at: null })
      return res.status(200).json({
        guardianEmail: patient?.email || null,
        guardianName: [patient?.guardian_first_name, patient?.guardian_last_name].filter(Boolean).join(' ') || null,
        allowClinicalEmail: await allowClinicalEmail(db),
        share: share ? { sections: share.sections, emailMode: share.email_mode || 'none', emailStatus: share.email_status || null, sharedAt: share.shared_at } : null,
      })
    }

    // Builds and sends the email for an active share. The address always comes from the patient record, never from the request.
    const emailFor = async (share, mode) => {
      const patient = await db.collection('patients').findOne({ _id: patientId }, { projection: { email: 1, guardian_first_name: 1, guardian_last_name: 1 } })
      if (!patient?.email) return { ok: false, error: 'No guardian email on file.' }
      const fields = mode === 'text' ? Object.fromEntries(share.sections.map((k) => [k, decryptField(note[k], id, k) ?? ''])) : {}
      const token = newLinkToken()
      const expires = linkExpiry()
      const link = `${appBase(req)}/notes?note=${id}&t=${token}`
      const result = await sendShareEmail(
        { mode, guardianName: [patient.guardian_first_name, patient.guardian_last_name].filter(Boolean).join(' '), patientName: note.patient_name, therapistName: note.signed_by_name || note.employee_name, sessionDate: note.session_date, summary: share.summary || '', sections: fields, link },
        { to: patient.email, toName: [patient.guardian_first_name, patient.guardian_last_name].filter(Boolean).join(' ') },
      )
      await db.collection('note_shares').updateOne({ _id: share._id }, { $set: { email_mode: mode, email_status: result.ok ? 'sent' : 'failed', email_sent_at: result.ok ? new Date() : null, email_attempts: result.attempts, link_token_hash: mode === 'link' ? hashToken(token) : null, link_expires_at: mode === 'link' ? expires : null } })
      await audit(db, { user, action: result.ok ? 'share_email_sent' : 'share_email_failed', patientId, noteId: _id, ip, meta: { mode, sections: share.sections } })
      return result
    }

    if (action === 'share') {
      if (await tooManyRequests(res, `share:${user._id}`, { max: 10, windowMs: 60 * 1000, userId: user._id })) return
      if (note.status !== 'signed' || note.voided) return fail(res, 409, 'Sign this note before sharing it. Only a signed and locked note can be shared.')
      const sections = SOAP_FIELDS.filter((f) => Array.isArray(body.sections) && body.sections.includes(f))
      if (!sections.length) return fail(res, 400, 'Choose at least one section to share.', { fields: { sections: 'Choose at least one section.' } })
      const summary = cleanText(body.summary).slice(0, 1000)
      const domain = cleanText(body.domain).slice(0, 150) || null
      const emailMode = EMAIL_MODES.includes(body.emailMode) ? body.emailMode : 'none'
      if (emailMode !== 'none') {
        const patient = await db.collection('patients').findOne({ _id: patientId }, { projection: { email: 1 } })
        if (!patient?.email) return fail(res, 400, 'There is no guardian email on file for this patient, so the email cannot be sent. Turn the email off or add the email first.', { fields: { email: 'No guardian email on file.' } })
        if (emailMode === 'text' && !(await allowClinicalEmail(db))) return fail(res, 403, 'The clinic does not allow clinical content in email. Use the secure link instead.', { fields: { emailMode: 'Not allowed by the clinic.' } })
        if (emailMode === 'text' && sections.includes('assessment') && body.confirmAssessment !== true) return fail(res, 400, 'Confirm that you want the Assessment in the email.', { code: 'CONFIRM_ASSESSMENT' })
      }
      const keepAddenda = (await db.collection('note_shares').findOne({ note_id: _id, revoked_at: null }, { projection: { addendum_ids: 1 } }))?.addendum_ids || []
      await db.collection('note_shares').updateMany({ note_id: _id, revoked_at: null }, { $set: { revoked_at: now, revoked_by: user._id } })
      const share = { note_id: _id, patient_id: patientId, recipient_type: 'guardian', sections, summary: summary || null, domain, shared_by: user._id, shared_at: now, revoked_at: null, email_mode: emailMode, email_status: null, email_sent_at: null, link_token_hash: null, link_expires_at: null, addendum_ids: keepAddenda }
      const { insertedId } = await db.collection('note_shares').insertOne(share)
      await db.collection('therapy_notes').updateOne({ _id }, { $set: { shared_with_guardian: true, shared_summary: summary || null, shared_at: now, title: domain, updated_at: now } })
      await audit(db, { user, action: 'share', patientId, noteId: _id, ip, meta: { sections, emailMode } })
      let emailStatus = null
      if (emailMode !== 'none') emailStatus = (await emailFor({ ...share, _id: insertedId }, emailMode)).ok ? 'sent' : 'failed'
      return res.status(200).json({ ok: true, sections, sectionLabels: sections.map((s) => SECTION_LABEL[s]), emailMode, emailStatus, emailed: emailStatus === 'sent' })
    }

    if (action === 'resend') {
      if (await tooManyRequests(res, `share:${user._id}`, { max: 10, windowMs: 60 * 1000, userId: user._id })) return
      const share = await db.collection('note_shares').findOne({ note_id: _id, revoked_at: null })
      if (!share) return fail(res, 404, 'This note is not shared.')
      const mode = share.email_mode === 'text' || share.email_mode === 'link' ? share.email_mode : 'link'
      if (mode === 'text' && !(await allowClinicalEmail(db))) return fail(res, 403, 'The clinic does not allow clinical content in email.')
      await audit(db, { user, action: 'share_email_resend', patientId, noteId: _id, ip, meta: { mode } })
      const r = await emailFor(share, mode)
      if (!r.ok) return fail(res, 502, 'The email could not be sent. The note is still shared. Try again in a moment.', { emailStatus: 'failed' })
      return res.status(200).json({ ok: true, emailStatus: 'sent', emailMode: mode })
    }

    if (action === 'share-addendum') {
      const share = await db.collection('note_shares').findOne({ note_id: _id, revoked_at: null })
      if (!share) return fail(res, 409, 'Share the note first. An addendum is shown under a shared note.')
      if (!ObjectId.isValid(body.addendumId)) return fail(res, 400, 'Invalid addendum.')
      const ad = await db.collection('therapy_notes').findOne({ _id: new ObjectId(body.addendumId), addendum_to: _id, status: 'signed', voided: { $ne: true } }, { projection: { _id: 1 } })
      if (!ad) return fail(res, 404, 'Addendum not found.')
      await db.collection('note_shares').updateOne({ _id: share._id }, { $addToSet: { addendum_ids: ad._id } })
      await audit(db, { user, action: 'share_addendum', patientId, noteId: _id, ip, meta: { addendumId: String(ad._id) } })
      return res.status(200).json({ ok: true })
    }

    if (action === 'unshare') {
      await db.collection('note_shares').updateMany({ note_id: _id, revoked_at: null }, { $set: { revoked_at: now, revoked_by: user._id } })
      await db.collection('therapy_notes').updateOne({ _id }, { $set: { shared_with_guardian: false, shared_summary: null, shared_at: null, updated_at: now } })
      await audit(db, { user, action: 'unshare', patientId, noteId: _id, ip })
      return res.status(200).json({ ok: true })
    }

    return fail(res, 404, 'Not found.')
  } catch (err) {
    console.error('notes/:id error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not complete that request.' })
  }
}
