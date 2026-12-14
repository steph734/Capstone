// Add New Staff step 3 ("Documents"): the new hire uploads their own documents. See ../staffOnboarding.js for the flow.
//
// Owner / Super Admin
//   POST /api/owner/staff/:id/invite                          send or resend the one-time sign-in link  { email? }
//   GET  /api/owner/staff/:id/documents                       status, invite info and the 4 documents (no file URLs)
//   POST /api/owner/staff/:id/documents/:type/view            a 10-minute signed URL for one file (audited)
//   POST /api/owner/staff/:id/documents/:type/request-replace { reason }
//   POST /api/owner/staff/:id/documents/:type                 the Owner adds or replaces a file (multipart `file`, audited)
//   POST|DELETE /api/owner/staff-drafts/:draftId/documents/:type        Add New Staff "I will upload them"
//   POST /api/owner/staff-drafts/:draftId/documents/:type/view
//   DELETE /api/owner/staff-drafts/:draftId                   discard every draft
//   POST /api/owner/staff/:id/finish                          step 4: activate the account
// New hire (signed in, users.status = 'Invited')
//   GET  /api/me/onboarding                                   what the setup modal shows
//   POST /api/me/onboarding/password                          { password } (SHA-256'd in the browser, like every password here)
//   POST /api/me/documents/:type                              multipart `file`
//   POST /api/me/documents/submit                             send all 4 to the Owner
// Public (authenticated by the token itself)
//   POST /api/staff-invite/accept       { token }  -> a session for the hire
//   POST /api/staff-invite/request-new  { token }  -> tells the Owner the link expired
//   GET  /api/staff-files/:token                     the file, when the signed token is valid and unexpired
import bcrypt from 'bcryptjs'
import multer from 'multer'
import { getMongo, getDb } from '../mongo.js'
import { requireSession, createSession, getClientIp } from '../session.js'
import { blockingFor, downtimeBody } from '../downtime.js'
import {
  DOC_TYPES, DOC_LABELS, LEGACY_DOC_KEY, STATUS, toId, httpError, hashToken, validateUpload, saveDocument, streamFile, signFileUrl, readFileToken,
  ensureIndexes, auditStaff, fullName, assertCanManage, ownersFor, notify, issueInvite, docsFor, allUploaded, appBase,
  recordFirstSignIn, DRAFT_ID_RE, cleanupDrafts, findDrafts, saveDraft, removeDrafts,
} from '../staffOnboarding.js'
import { sendStaffLogin } from '../staffLogin.js'
import { sendReuploadRequestEmail, sendDocumentsReceivedEmail, sendNewLinkRequestedEmail, sendAccountReadyEmail } from '../staffOnboardingEmails.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const OWNER_ROLES = ['Owner', 'Super Admin']

// One file per request, kept in memory, refused above 5 MB before it is even read in full.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file')
function readFile(req, res) {
  return new Promise((resolve, reject) => upload(req, res, (err) => {
    if (!err) return resolve(req.file || null)
    if (err.code === 'LIMIT_FILE_SIZE') return reject(httpError(400, 'This file is over 5 MB. Upload a smaller PDF, JPG or PNG.'))
    return reject(httpError(400, 'Could not read the uploaded file.'))
  }))
}

// Runs a handler with the database ready and turns thrown httpErrors into JSON answers.
const route = (fn) => async (req, res) => {
  try {
    await getMongo()
    const db = await getDb()
    await ensureIndexes(db)
    return await fn(req, res, db)
  } catch (err) {
    if (err?.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('staff onboarding error:', err)
    return res.status(500).json({ error: err?.status ? err.message : 'Something went wrong. Please try again.' })
  }
}
const only = (method, req, res) => {
  if (req.method === method) return true
  res.setHeader('Allow', method)
  res.status(405).json({ error: 'Method not allowed' })
  return false
}
const docType = (req) => {
  const t = String(req.params.type || '')
  if (!DOC_TYPES.includes(t)) throw httpError(400, 'Unknown document type.')
  return t
}

// The hire this Owner is working on, after the access check.
async function ownerTarget(req, res, db) {
  const ctx = await requireSession(req, res, { roles: OWNER_ROLES })
  if (!ctx) return null
  const id = toId(req.params.id)
  if (!id) throw httpError(400, 'Invalid staff id.')
  const employee = await db.collection('employees').findOne({ _id: id })
  if (!employee) throw httpError(404, 'Staff member not found.')
  await assertCanManage(db, ctx.user, employee)
  return { ctx, employee }
}

function inviteView(invite) {
  if (!invite) return null
  return { sent_at: invite.created_at, expires_at: invite.expires_at, signed_in_at: invite.used_at || null, expired: !invite.used_at && invite.expires_at < new Date(), email: invite.email }
}

async function ownerView(db, employee) {
  const [docs, invite, user, branch] = await Promise.all([
    docsFor(db, employee._id),
    db.collection('staff_invites').findOne({ staff_id: employee._id, revoked_at: null }, { sort: { created_at: -1 } }),
    db.collection('users').findOne({ _id: employee.user_id }, { projection: { email: 1, status: 1 } }),
    db.collection('branchs').findOne({ _id: employee.branch_id }, { projection: { branch_name: 1 } }),
  ])
  return {
    staff: { id: String(employee._id), name: fullName(employee), first_name: employee.first_name, email: user?.email || employee.email, role: employee.specialty || employee.position || 'Therapist', branch: branch?.branch_name || '' },
    onboarding_status: employee.onboarding_status || null,
    documents_status: employee.documents_status || null,
    documents_uploaded_by: employee.documents_uploaded_by || 'employee',
    first_signed_in_at: employee.first_signed_in_at || null,
    submitted_at: employee.documents_submitted_at || null,
    invite: inviteView(invite),
    documents: docs,
    ready: allUploaded(docs),
  }
}

// ── Owner ─────────────────────────────────────────────────────────────────────

export const ownerInvite = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await ownerTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  const user = await db.collection('users').findOne({ _id: employee.user_id })
  if (!user) throw httpError(404, 'This staff member has no account.')
  // An added staff member can get the login again only while they have not set their own password.
  const added = Boolean(employee.approved_at) || employee.onboarding_status === STATUS.ACTIVE
  if (added && !user.must_change_password) throw httpError(409, 'This staff member is already active.')

  // The Owner may correct the address before the hire has signed in.
  let email = String(req.body?.email || user.email).trim().toLowerCase()
  if (!EMAIL_RE.test(email)) throw httpError(400, 'Please enter a valid email address.')
  if (email !== user.email) {
    if (employee.first_signed_in_at) throw httpError(409, 'The email cannot be changed after they have signed in.')
    if (await db.collection('users').findOne({ email, _id: { $ne: user._id } }, { projection: { _id: 1 } })) throw httpError(409, 'That email is already registered.')
    await db.collection('users').updateOne({ _id: user._id }, { $set: { email, updated_at: new Date() } })
    await db.collection('employees').updateOne({ _id: employee._id }, { $set: { email, updated_at: new Date() } })
  }

  const earlier = await db.collection('staff_invites').countDocuments({ staff_id: employee._id })
  const name = fullName(employee)
  if (!added && !employee.first_signed_in_at) await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.INVITED, documents_status: 'pending' } })

  let sent
  try {
    sent = await sendStaffLogin(db, { employee, user, email, createdBy: ctx.user._id, base: appBase(req) })
  } catch (err) {
    // The new link is already the only valid one; say so instead of pretending it was delivered.
    console.error('staff login email failed:', err.message)
    await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_invite_email_failed', staffId: employee._id, description: `Could not email the sign-in link to ${name} (${email}).` })
    throw httpError(502, 'We could not send the email. Check the address and try Resend login.')
  }
  const resent = earlier > 0
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: resent ? 'staff_invite_resent' : 'staff_invite_sent', staffId: employee._id, description: `${resent ? 'Resent' : 'Sent'} login details to ${name} (${email}): one-time sign-in link${sent.hasTempPassword ? ' and a new temporary password (not shown)' : ''}; older links${sent.hasTempPassword ? ' and passwords' : ''} invalidated.` })
  return res.json({ ok: true, resent, ...(await ownerView(db, await db.collection('employees').findOne({ _id: employee._id }))) })
})

export const ownerDocuments = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const t = await ownerTarget(req, res, db)
  if (!t) return
  return res.json(await ownerView(db, t.employee))
})

export const ownerDocumentView = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const type = docType(req)
  const t = await ownerTarget(req, res, db)
  if (!t) return
  const doc = await db.collection('staff_documents').findOne({ staff_id: t.employee._id, type })
  if (!doc?.file_key) throw httpError(404, 'This document has not been uploaded yet.')
  await auditStaff(db, { user: t.ctx.user, ip: t.ctx.ip, action: 'staff_document_viewed', staffId: t.employee._id, description: `Opened ${fullName(t.employee)}'s ${DOC_LABELS[type]}.`, meta: { type } })
  return res.json(signFileUrl(doc.file_key, t.employee._id))
})

export const ownerRequestReplace = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const type = docType(req)
  const t = await ownerTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (employee.onboarding_status === STATUS.ACTIVE) throw httpError(409, 'This staff member is already active.')
  const reason = String(req.body?.reason || '').trim().slice(0, 300)
  if (!reason) throw httpError(400, 'Add a short reason so they know what to fix.')
  const r = await db.collection('staff_documents').updateOne({ staff_id: employee._id, type, file_key: { $ne: null } }, { $set: { status: 'replace_requested', replace_reason: reason, replace_requested_at: new Date(), replace_requested_by: ctx.user._id } })
  if (!r.matchedCount) throw httpError(404, 'This document has not been uploaded yet.')
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.REUPLOAD, documents_status: 'pending', updated_at: new Date() } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_document_replace_requested', staffId: employee._id, description: `Asked ${fullName(employee)} for a new upload of their ${DOC_LABELS[type]}: ${reason}`, meta: { type } })
  const user = await db.collection('users').findOne({ _id: employee.user_id }, { projection: { email: 1 } })
  try {
    await sendReuploadRequestEmail({ email: user?.email || employee.email, name: fullName(employee), docLabel: DOC_LABELS[type], reason, signInUrl: `${appBase(req)}/login` })
  } catch (err) { console.error('reupload email failed:', err.message) }
  return res.json(await ownerView(db, await db.collection('employees').findOne({ _id: employee._id })))
})

export const ownerUploadOnBehalf = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const type = docType(req)
  const t = await ownerTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  // The Owner (or Super Admin) may add or replace a document for any staff member of their clinic; each one is audited.
  const added = Boolean(employee.approved_at) || employee.onboarding_status === STATUS.ACTIVE
  const file = await readFile(req, res)
  const mime = validateUpload(file)
  const hadLegacy = Boolean(employee.documents?.[LEGACY_DOC_KEY[type]])
  const { replaced } = await saveDocument(db, { employee, type, file, mime, uploader: ctx.user })
  await db.collection('staff_documents').updateOne({ staff_id: employee._id, type }, { $set: { review: 'verified_by_owner', verified_by: ctx.user._id, verified_at: new Date() } })
  if (replaced || hadLegacy) {
    const holder = await db.collection('users').findOne({ _id: employee.user_id }, { projection: { email: 1 } })
    await notify(db, [holder?.email], { title: 'Your documents were updated', body: 'The clinic owner replaced a document on your staff record.', link: '/profile' })
  }
  const docs = await docsFor(db, employee._id)
  if (!added && allUploaded(docs)) await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.RECEIVED, documents_status: 'received', documents_submitted_at: new Date() } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_document_uploaded_by_owner', staffId: employee._id, description: `${replaced ? 'Replaced' : 'Uploaded'} ${fullName(employee)}'s ${DOC_LABELS[type]} (${file.size} bytes).`, meta: { type, size: file.size, mime } })
  return res.json(await ownerView(db, await db.collection('employees').findOne({ _id: employee._id })))
})

export const ownerFinish = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await ownerTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (employee.onboarding_status === STATUS.ACTIVE) throw httpError(409, 'This staff member is already active.')
  const docs = await docsFor(db, employee._id)
  if (!allUploaded(docs)) throw httpError(409, 'All 4 documents must be uploaded (and no new upload pending) before you can add this staff member.')

  const now = new Date()
  const user = await db.collection('users').findOne({ _id: employee.user_id })
  await db.collection('users').updateOne({ _id: employee.user_id }, { $set: { status: 'Active', is_verified: true, updated_at: now } })
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { status: 'active', onboarding_status: STATUS.ACTIVE, documents_status: 'approved', approved_at: now, updated_at: now } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_onboarding_finished', staffId: employee._id, description: `Reviewed ${fullName(employee)}'s documents and added them as ${employee.specialty || employee.position || 'staff'}; account activated.` })

  // If they never chose a password (documents uploaded on their behalf), the email carries a fresh one-time link.
  let oneTimeLink = null
  if (user?.must_change_password) {
    const { token } = await issueInvite(db, { employee, userId: user._id, email: user.email, createdBy: ctx.user._id })
    oneTimeLink = `${appBase(req)}/staff-invite?token=${encodeURIComponent(token)}`
  }
  try { await sendAccountReadyEmail({ email: user?.email || employee.email, name: fullName(employee), link: `${appBase(req)}/login`, oneTimeLink }) } catch (err) { console.error('account ready email failed:', err.message) }
  const fresh = await db.collection('employees').findOne({ _id: employee._id })
  return res.json({ ok: true, employee: fresh })
})

// GET /api/staff-files/:token -- public route; the signed, 10-minute token is the permission.
export const staffFile = route(async (req, res) => {
  if (!only('GET', req, res)) return
  const p = readFileToken(req.params.token)
  if (!p) return res.status(403).json({ error: 'This file link has expired. Open the document again from TherapyPro.' })
  return streamFile(p.f, res)
})

// ── Drafts: the Owner uploads before the staff record exists ──────────────────

async function draftTarget(req, res, db) {
  const ctx = await requireSession(req, res, { roles: OWNER_ROLES })
  if (!ctx) return null
  const draftId = String(req.params.draftId || '')
  if (!DRAFT_ID_RE.test(draftId)) throw httpError(400, 'Invalid upload id.')
  return { ctx, draftId }
}

export const draftDocument = route(async (req, res, db) => {
  if (!['POST', 'DELETE'].includes(req.method)) { res.setHeader('Allow', 'POST, DELETE'); return res.status(405).json({ error: 'Method not allowed' }) }
  const type = docType(req)
  const t = await draftTarget(req, res, db)
  if (!t) return
  const { ctx, draftId } = t
  if (req.method === 'DELETE') {
    await removeDrafts(db, { draftId, ownerId: ctx.user._id, type })
    return res.json({ ok: true })
  }
  const branchId = toId(req.query?.branchId)
  if (!branchId) throw httpError(400, 'Choose a branch first.')
  await assertCanManage(db, ctx.user, { branch_id: branchId })
  await cleanupDrafts(db).catch((err) => console.error('draft cleanup failed:', err.message))
  const file = await readFile(req, res)
  const mime = validateUpload(file)
  const row = await saveDraft(db, { draftId, owner: ctx.user, branchId, type, file, mime })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_document_uploaded_by_owner', description: `Uploaded a ${DOC_LABELS[type]} for a new staff member (${file.size} bytes).`, meta: { type, size: file.size, mime } })
  return res.json({ ok: true, document: { type, file_name: row.file_name, size: row.size } })
})

export const draftDocumentView = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const type = docType(req)
  const t = await draftTarget(req, res, db)
  if (!t) return
  const row = (await findDrafts(db, { draftId: t.draftId, ownerId: t.ctx.user._id })).find((d) => d.type === type)
  if (!row) throw httpError(404, 'This document has not been uploaded yet.')
  return res.json(signFileUrl(row.file_key, t.draftId))
})

export const draftDiscard = route(async (req, res, db) => {
  if (!only('DELETE', req, res)) return
  const t = await draftTarget(req, res, db)
  if (!t) return
  await removeDrafts(db, { draftId: t.draftId, ownerId: t.ctx.user._id })
  return res.json({ ok: true })
})

// ── Invite link (public) ──────────────────────────────────────────────────────

async function findInvite(db, token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null
  return db.collection('staff_invites').findOne({ token_hash: hashToken(token) })
}

export const inviteAccept = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const invite = await findInvite(db, req.body?.token)
  if (!invite) return res.status(404).json({ error: 'This sign-in link is not valid.', code: 'INVITE_INVALID' })
  if (invite.revoked_at) return res.status(410).json({ error: 'A newer sign-in link was sent. Use the most recent email.', code: 'INVITE_REPLACED' })
  if (invite.used_at) return res.status(410).json({ error: 'This link was already used. Sign in with your email and password.', code: 'INVITE_USED' })
  if (invite.expires_at < new Date()) return res.status(410).json({ error: 'This link expired.', code: 'INVITE_EXPIRED' })

  // System maintenance: same rule as the login form, checked BEFORE the link is used up so it still works afterwards.
  const holder = await db.collection('users').findOne({ _id: invite.user_id }, { projection: { role: 1, maintenance_bypass: 1 } })
  const down = holder && await blockingFor(db, holder)
  if (down) return res.status(503).json(downtimeBody(down))

  // Single use, even if two tabs open it at the same moment.
  const now = new Date()
  const claimed = await db.collection('staff_invites').findOneAndUpdate(
    { _id: invite._id, used_at: null, revoked_at: null, expires_at: { $gt: now } },
    { $set: { used_at: now, used_ip: getClientIp(req) } },
  )
  if (!claimed) return res.status(410).json({ error: 'This link was already used. Sign in with your email and password.', code: 'INVITE_USED' })

  const user = await db.collection('users').findOne({ _id: invite.user_id })
  if (!user || user.is_archived) return res.status(403).json({ error: 'This account is no longer available. Contact the clinic owner.', code: 'ACCOUNT_BLOCKED' })
  await db.collection('users').updateOne({ _id: user._id }, { $set: { is_verified: true, last_login: now, failed_login_attempts: user.failed_login_attempts ?? 0, updated_at: now } })
  await recordFirstSignIn(db, user, getClientIp(req), 'one-time link')

  const token = await createSession(user, req, { mfa: false })
  return res.json({
    token,
    user: { id: String(user._id), name: user.full_name, full_name: user.full_name, username: user.username, email: user.email, role: user.role, is_verified: true, status: user.status, avatar: '/therapy-pro-logo.png', onboarding: user.status === 'Invited' || Boolean(user.must_change_password) },
  })
})

export const inviteRequestNew = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const invite = await findInvite(db, req.body?.token)
  // Same answer whatever the token, so this cannot be used to probe for links.
  const ok = () => res.json({ ok: true, message: 'We let the clinic owner know. You will get a new email when they resend your link.' })
  if (!invite) return ok()
  const employee = await db.collection('employees').findOne({ _id: invite.staff_id })
  if (!employee || employee.onboarding_status === STATUS.ACTIVE) return ok()
  if (employee.new_link_requested_at && Date.now() - new Date(employee.new_link_requested_at).getTime() < 60 * 60 * 1000) return ok()
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { new_link_requested_at: new Date() } })
  const { owners } = await ownersFor(db, employee)
  const name = fullName(employee)
  const link = `${appBase(req)}/owner/staff?resume=${employee._id}`
  await notify(db, owners.map((o) => o.email), { title: 'New sign-in link requested', body: `${name}'s link expired. Open their record and choose Resend login.`, link: `/owner/staff?resume=${employee._id}` })
  await Promise.all(owners.map((o) => sendNewLinkRequestedEmail({ email: o.email, ownerName: o.full_name, staffName: name, link }).catch((err) => console.error('new link email failed:', err.message))))
  await auditStaff(db, { user: { _id: invite.user_id, role: 'Therapist' }, ip: getClientIp(req), action: 'staff_new_link_requested', staffId: employee._id, description: `${name} opened an expired sign-in link and asked the owner for a new one.` })
  return ok()
})

// ── The new hire ──────────────────────────────────────────────────────────────

async function meTarget(req, res, db) {
  const ctx = await requireSession(req, res)
  if (!ctx) return null
  const employee = await db.collection('employees').findOne({ user_id: ctx.user._id })
  return { ctx, employee }
}
const inSetup = (user) => user.status === 'Invited' || Boolean(user.must_change_password)

export const meOnboarding = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const t = await meTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (!inSetup(ctx.user) || !employee) return res.json({ required: false })
  const [docs, owners] = await Promise.all([docsFor(db, employee._id), ownersFor(db, employee)])
  const status = employee.onboarding_status || STATUS.UPLOADING
  const submitted = status === STATUS.RECEIVED || (ctx.user.status !== 'Invited')
  return res.json({
    required: true,
    step: ctx.user.must_change_password ? 'password' : submitted ? 'done' : 'documents',
    name: ctx.user.full_name, first_name: employee.first_name,
    password_only: ctx.user.status !== 'Invited', // nothing to upload, only the new password
    owner_name: owners.owners[0]?.full_name || 'The clinic owner', branch: owners.branchName,
    onboarding_status: status,
    documents: docs.map(({ has_file, ...d }) => d),
    // While the Owner has asked for a new upload, only those files can be changed.
    replace_only: status === STATUS.REUPLOAD ? docs.filter((d) => d.status === 'replace_requested').map((d) => d.type) : null,
  })
})

export const meOnboardingPassword = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await meTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (!ctx.user.must_change_password) throw httpError(409, 'Your password is already set.')
  const password = String(req.body?.password || '')
  // The browser sends a SHA-256 hex digest (see utils/hash.js); length and character rules are checked there.
  if (!/^[a-f0-9]{64}$/i.test(password)) throw httpError(400, 'Please choose a valid password.')
  if (ctx.user.password && await bcrypt.compare(password, ctx.user.password)) throw httpError(400, 'Choose a password different from the temporary one in your email.')
  const now = new Date()
  await db.collection('users').updateOne({ _id: ctx.user._id }, { $set: { password: await bcrypt.hash(password, 10), must_change_password: false, password_change_at: now, updated_at: now }, $unset: { temp_password_expires_at: '' } })
  // Step 1 done: the invite moves on to "uploading" (step 2).
  if (employee && (!employee.onboarding_status || employee.onboarding_status === STATUS.INVITED)) {
    await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.UPLOADING, first_signed_in_at: employee.first_signed_in_at || now, updated_at: now } })
  }
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_password_set', staffId: employee?._id, description: `${ctx.user.full_name} set a new password on first sign-in.` })
  return res.json({ ok: true })
})

export const meDocumentUpload = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const type = docType(req)
  const t = await meTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (!employee || ctx.user.status !== 'Invited') throw httpError(403, 'There is nothing to upload for your account.', 'FORBIDDEN')
  if (ctx.user.must_change_password) throw httpError(403, 'Set your new password first.', 'PASSWORD_REQUIRED')
  const status = employee.onboarding_status
  if (status === STATUS.RECEIVED || status === STATUS.ACTIVE) throw httpError(409, 'Your documents were already sent to the owner.')
  if (status === STATUS.REUPLOAD) {
    const doc = await db.collection('staff_documents').findOne({ staff_id: employee._id, type })
    if (doc?.status !== 'replace_requested') throw httpError(409, 'The owner only asked for a new upload of another document.')
  }
  const file = await readFile(req, res)
  const mime = validateUpload(file)
  const { replaced } = await saveDocument(db, { employee, type, file, mime, uploader: ctx.user })
  if (status === STATUS.INVITED || !status) await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.UPLOADING } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: replaced ? 'staff_document_replaced' : 'staff_document_uploaded', staffId: employee._id, description: `${ctx.user.full_name} ${replaced ? 'replaced' : 'uploaded'} their ${DOC_LABELS[type]} (${file.originalname}, ${file.size} bytes).`, meta: { type, size: file.size, mime } })
  const docs = await docsFor(db, employee._id)
  return res.json({ ok: true, documents: docs.map(({ has_file, ...d }) => d) })
})

export const meDocumentsSubmit = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await meTarget(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  if (!employee || ctx.user.status !== 'Invited') throw httpError(403, 'There is nothing to send for your account.', 'FORBIDDEN')
  if (ctx.user.must_change_password) throw httpError(403, 'Set your new password first.', 'PASSWORD_REQUIRED')
  if (employee.onboarding_status === STATUS.RECEIVED) return res.json({ ok: true, already: true })
  const docs = await docsFor(db, employee._id)
  if (!allUploaded(docs)) throw httpError(409, 'Upload all 4 documents first.')
  const now = new Date()
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.RECEIVED, documents_status: 'received', documents_submitted_at: now, updated_at: now } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_documents_submitted', staffId: employee._id, description: `${ctx.user.full_name} sent all 4 documents to the owner.` })

  // Bell + email to the Owner.
  const { owners } = await ownersFor(db, employee)
  const name = fullName(employee)
  const path = `/owner/staff?resume=${employee._id}`
  await notify(db, owners.map((o) => o.email), { title: 'Documents received', body: `${name} uploaded all 4 documents. Check them and finish Review & add.`, link: path })
  await Promise.all(owners.map((o) => sendDocumentsReceivedEmail({ email: o.email, ownerName: o.full_name, staffName: name, link: `${appBase(req)}${path}` }).catch((err) => console.error('documents received email failed:', err.message))))
  return res.json({ ok: true })
})
