// Add New Staff, step 3: the new hire uploads their own documents.
//
// Flow: the Owner creates the hire (steps 1-2), then "Send login and request documents" emails a one-time sign-in
// link (48 h, single use, only its SHA-256 hash is stored). The hire signs in through that link, sets a new password,
// uploads PTR / PRC / diploma / valid ID and sends them to the Owner. The Owner checks each file (10-minute signed
// URLs), may ask for a new upload of one file, and finishes step 4, which activates the account.
//
// Until then the account has users.status = 'Invited' (and must_change_password until a password is chosen): the API
// guard (guard.js) refuses every route except the setup ones.
//
// Collections:
//   staff_invites   { _id, staff_id, user_id, email, token_hash, expires_at, used_at, revoked_at, created_by, created_at }
//   staff_documents { _id, staff_id, type, file_key, file_name, size, mime, uploaded_by, uploaded_at, status, replace_reason }
// The file bytes live in the private GridFS bucket `staff_documents` (staff_documents.files / .chunks), never public.
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { ObjectId } from 'mongodb'
import { signToken, verifyToken } from './session.js'
import { audit } from './noteAccess.js'

export const DOC_TYPES = ['ptr', 'prc', 'diploma', 'valid_id']
export const DOC_LABELS = { ptr: 'Professional License (PTR)', prc: 'PRC License', diploma: 'Diploma / Certificate', valid_id: 'Valid ID' }
// employees.documents uses the older key names (the Staff page's View modal reads them).
export const LEGACY_DOC_KEY = { ptr: 'ptr', prc: 'prc', diploma: 'diploma', valid_id: 'id' }

export const INVITE_TTL_MS = 48 * 60 * 60 * 1000
export const FILE_URL_TTL_MS = 10 * 60 * 1000
export const MAX_DOC_BYTES = 5 * 1024 * 1024
export const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png']

// new hire status, kept on employees.onboarding_status
export const STATUS = { INVITED: 'invited', UPLOADING: 'uploading', RECEIVED: 'documents_received', REUPLOAD: 'needs_reupload', ACTIVE: 'active' }

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex')
export const newToken = () => crypto.randomBytes(32).toString('base64url')
export const toId = (v) => (v && ObjectId.isValid(String(v)) ? new ObjectId(String(v)) : null)
export const httpError = (status, message, code) => Object.assign(new Error(message), { status, code })

// The file's real type from its first bytes. The browser's Content-Type is only a claim.
export function sniffMime(buf) {
  if (!buf || buf.length < 4) return null
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf' // %PDF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  return null
}

// Server-side check of an uploaded file (multer memory storage). Throws a 400 the route returns as is.
export function validateUpload(file) {
  if (!file) throw httpError(400, 'Choose a file to upload.')
  if (file.size > MAX_DOC_BYTES) throw httpError(400, 'This file is over 5 MB. Upload a smaller PDF, JPG or PNG.')
  const declared = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype
  const real = sniffMime(file.buffer)
  if (!real || !ALLOWED_MIME.includes(declared) || real !== declared) throw httpError(400, 'Only PDF, JPG or PNG files can be uploaded.')
  return real
}

const safeName = (name) => String(name || 'document').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document'

function bucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'staff_documents' })
}

export async function putFile(file, mime) {
  const id = new mongoose.Types.ObjectId()
  await new Promise((resolve, reject) => {
    const up = bucket().openUploadStreamWithId(id, safeName(file.originalname), { metadata: { contentType: mime } })
    up.on('error', reject)
    up.on('finish', resolve)
    up.end(file.buffer)
  })
  return id.toString()
}

export async function deleteFile(fileKey) {
  if (!fileKey || !ObjectId.isValid(String(fileKey))) return
  await bucket().delete(new mongoose.Types.ObjectId(String(fileKey))).catch(() => {})
}

export async function streamFile(fileKey, res) {
  const id = toId(fileKey)
  if (!id) throw httpError(404, 'Document not found.')
  const [file] = await bucket().find({ _id: id }).toArray()
  if (!file) throw httpError(404, 'Document not found.')
  res.set('Content-Type', file.metadata?.contentType || 'application/octet-stream')
  res.set('Content-Disposition', `inline; filename="${safeName(file.filename)}"`)
  res.set('Cache-Control', 'private, no-store')
  bucket().openDownloadStream(file._id).on('error', () => res.status(404).end()).pipe(res)
}

// A 10-minute link to one file. Signed with the server's SESSION_SECRET, so it cannot be made or altered in a browser.
export function signFileUrl(fileKey, staffId) {
  const token = signToken({ k: 'sdoc', f: String(fileKey), s: String(staffId), exp: Date.now() + FILE_URL_TTL_MS })
  return { url: `/api/staff-files/${token}`, expires_at: new Date(Date.now() + FILE_URL_TTL_MS) }
}
export function readFileToken(token) {
  const p = verifyToken(token)
  if (!p || p.k !== 'sdoc' || !p.f || !(p.exp > Date.now())) return null
  return p
}

let indexesReady = false
export async function ensureIndexes(db) {
  if (indexesReady) return
  indexesReady = true
  await Promise.all([
    db.collection('staff_invites').createIndex({ token_hash: 1 }, { unique: true }),
    db.collection('staff_invites').createIndex({ staff_id: 1, created_at: -1 }),
    db.collection('staff_documents').createIndex({ staff_id: 1, type: 1 }, { unique: true }),
  ]).catch((err) => { indexesReady = false; console.error('staff onboarding indexes:', err.message) })
}

// Every step of this flow is written to the audit log. A failed write stops the action (audit() throws).
export async function auditStaff(db, { user, ip, action, description, staffId, meta = {} }) {
  await audit(db, { user, action, ip, description, meta: { ...meta, staff_id: staffId ? String(staffId) : undefined } })
}

export const fullName = (emp) => [emp?.first_name, emp?.middle_name, emp?.last_name].filter(Boolean).join(' ')

// Who may see this hire's files: the Owner of the hire's branch, or the Super Admin.
// Branches without a recorded owner belong to the (single) clinic Owner, as everywhere else in this app.
export async function assertCanManage(db, user, employee) {
  if (user.role === 'Super Admin') return
  if (user.role !== 'Owner') throw httpError(403, 'You do not have access to this.', 'FORBIDDEN')
  const branch = await db.collection('branchs').findOne({ _id: employee.branch_id }, { projection: { owner_id: 1, owner_user_id: 1 } })
  const owner = branch?.owner_id || branch?.owner_user_id
  if (owner && String(owner) !== String(user._id)) throw httpError(403, 'This staff member belongs to another clinic.', 'FORBIDDEN')
}

// The Owner(s) to notify about a hire: the branch owner, else every active Owner account.
export async function ownersFor(db, employee) {
  const branch = await db.collection('branchs').findOne({ _id: employee.branch_id }, { projection: { owner_id: 1, owner_user_id: 1, branch_name: 1 } })
  const ownerId = branch?.owner_id || branch?.owner_user_id
  const q = ownerId ? { _id: ownerId } : { role: 'Owner', is_archived: { $ne: true } }
  const owners = await db.collection('users').find(q, { projection: { email: 1, full_name: 1 } }).limit(5).toArray()
  return { owners, branchName: branch?.branch_name || '' }
}

export async function notify(db, emails, { title, body, link }) {
  const rows = [...new Set(emails.filter(Boolean).map((e) => String(e).toLowerCase()))]
    .map((recipient_email) => ({ recipient_email, type: 'staff_onboarding', title, body, link, read: false, created_at: new Date() }))
  if (rows.length) await db.collection('notifications').insertMany(rows).catch((err) => console.error('staff notification failed:', err.message))
}

// Issues a new single-use link and invalidates every older unused one for this hire. Returns the raw token (only
// ever placed in the email) and the stored row.
export async function issueInvite(db, { employee, userId, email, createdBy }) {
  const now = new Date()
  await db.collection('staff_invites').updateMany({ staff_id: employee._id, used_at: null, revoked_at: null }, { $set: { revoked_at: now } })
  const token = newToken()
  const row = { staff_id: employee._id, user_id: userId, email, token_hash: hashToken(token), expires_at: new Date(now.getTime() + INVITE_TTL_MS), used_at: null, revoked_at: null, created_by: createdBy, created_at: now }
  const { insertedId } = await db.collection('staff_invites').insertOne(row)
  return { token, invite: { ...row, _id: insertedId } }
}

// A fresh temporary password for a hire who has not chosen their own yet. Only its hash is stored (bcrypt over the
// SHA-256 the browser sends at login, like every password here). It expires with the sign-in link (48 h), replaces any
// earlier temporary password, and must be changed on first sign-in. The plain value goes into the email only: it is
// never stored, logged or returned by the API.
export async function issueTempPassword(db, userId) {
  const plain = crypto.randomBytes(9).toString('base64url') // 12 characters
  const digest = crypto.createHash('sha256').update(plain).digest('hex')
  const now = new Date()
  await db.collection('users').updateOne({ _id: userId }, {
    $set: { password: await bcrypt.hash(digest, 10), must_change_password: true, temp_password_expires_at: new Date(now.getTime() + INVITE_TTL_MS), password_change_at: null, updated_at: now },
  })
  return plain
}

// First sign-in of a new hire, through the one-time link or the emailed temporary password.
export async function recordFirstSignIn(db, user, ip, how) {
  const employee = await db.collection('employees').findOne({ user_id: user._id })
  if (!employee || employee.first_signed_in_at) return
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { first_signed_in_at: new Date(), ...(employee.onboarding_status === STATUS.INVITED ? { onboarding_status: STATUS.UPLOADING } : {}) } })
  await auditStaff(db, { user, ip, action: 'staff_first_sign_in', staffId: employee._id, description: `${user.full_name} signed in for the first time (${how}).` })
}

export async function docsFor(db, staffId) {
  const rows = await db.collection('staff_documents').find({ staff_id: staffId }).toArray()
  return DOC_TYPES.map((type) => {
    const d = rows.find((r) => r.type === type)
    return {
      type, label: DOC_LABELS[type],
      status: d ? d.status : 'missing', // 'missing' | 'uploaded' | 'replace_requested'
      file_name: d?.file_name || null, size: d?.size || null, mime: d?.mime || null,
      uploaded_at: d?.uploaded_at || null, uploaded_by_owner: Boolean(d && d.uploaded_by_role && d.uploaded_by_role !== 'Therapist'),
      replace_reason: d?.status === 'replace_requested' ? d.replace_reason || '' : null,
      has_file: Boolean(d?.file_key),
    }
  })
}
export const allUploaded = (docs) => docs.every((d) => d.status === 'uploaded')

// Stores one document (therapist upload, or the Owner's "upload on their behalf" fallback) and keeps
// employees.documents in step so the existing staff screens see it. Returns { replaced }.
export async function saveDocument(db, { employee, type, file, mime, uploader }) {
  const fileKey = await putFile(file, mime)
  const prev = await db.collection('staff_documents').findOne({ staff_id: employee._id, type })
  const now = new Date()
  await db.collection('staff_documents').updateOne(
    { staff_id: employee._id, type },
    {
      $set: { file_key: fileKey, file_name: safeName(file.originalname), size: file.size, mime, uploaded_by: uploader._id, uploaded_by_role: uploader.role, uploaded_at: now, status: 'uploaded', replace_reason: null },
      $setOnInsert: { staff_id: employee._id, type, created_at: now },
    },
    { upsert: true },
  )
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { [`documents.${LEGACY_DOC_KEY[type]}`]: fileKey, updated_at: now } })
  if (prev?.file_key && prev.file_key !== fileKey) await deleteFile(prev.file_key)
  return { replaced: Boolean(prev?.file_key) }
}

export function appBase(req) {
  const env = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/$/, '')
  if (env) return env
  const origin = String(req?.headers?.origin || '').replace(/\/$/, '')
  return /^https?:\/\/[^/]+$/.test(origin) ? origin : 'https://therapypro.app'
}

// ── Owner-uploaded drafts ─────────────────────────────────────────────────────
// Add New Staff, "I will upload them": the staff record does not exist yet, so the files are kept as drafts
//   staff_document_drafts { _id, draft_id, owner_id, branch_id, type, file_key, file_name, size, mime, created_at }
// tied to the signed-in owner, attached to the staff record on "Add", and deleted after 24 hours if never used.
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
export const DRAFT_ID_RE = /^[A-Za-z0-9-]{16,64}$/
const DRAFTS = 'staff_document_drafts'

export async function cleanupDrafts(db, now = new Date()) {
  const old = await db.collection(DRAFTS).find({ created_at: { $lt: new Date(now.getTime() - DRAFT_TTL_MS) } }).limit(50).toArray()
  for (const d of old) {
    await deleteFile(d.file_key)
    await db.collection(DRAFTS).deleteOne({ _id: d._id })
  }
  return old.length
}

export async function findDrafts(db, { draftId, ownerId }) {
  if (!DRAFT_ID_RE.test(String(draftId || ''))) return []
  return db.collection(DRAFTS).find({ draft_id: draftId, owner_id: ownerId, created_at: { $gte: new Date(Date.now() - DRAFT_TTL_MS) } }).toArray()
}

export async function saveDraft(db, { draftId, owner, branchId, type, file, mime }) {
  const fileKey = await putFile(file, mime)
  const key = { draft_id: draftId, owner_id: owner._id, type }
  const prev = await db.collection(DRAFTS).findOne(key)
  const row = { ...key, branch_id: branchId, file_key: fileKey, file_name: safeName(file.originalname), size: file.size, mime, created_at: new Date() }
  await db.collection(DRAFTS).updateOne(key, { $set: row }, { upsert: true })
  if (prev?.file_key) await deleteFile(prev.file_key)
  return row
}

export async function removeDrafts(db, { draftId, ownerId, type }) {
  const q = { draft_id: draftId, owner_id: ownerId, ...(type ? { type } : {}) }
  const rows = await db.collection(DRAFTS).find(q).toArray()
  await db.collection(DRAFTS).deleteMany(q)
  for (const r of rows) await deleteFile(r.file_key)
  return rows.length
}

// Moves drafts onto the new staff record (inside the caller's transaction when `session` is given).
export async function attachDrafts(db, { drafts, employeeId, owner, verified, session }) {
  if (!drafts.length) return
  const now = new Date()
  await db.collection('staff_documents').insertMany(drafts.map((d) => ({
    staff_id: employeeId, type: d.type, file_key: d.file_key, file_name: d.file_name, size: d.size, mime: d.mime,
    uploaded_by: owner._id, uploaded_by_role: owner.role, uploaded_at: d.created_at, status: 'uploaded', replace_reason: null, created_at: now,
    ...(verified ? { review: 'verified_by_owner', verified_by: owner._id, verified_at: now } : {}),
  })), { session })
  await db.collection('employees').updateOne({ _id: employeeId }, { $set: Object.fromEntries(drafts.map((d) => [`documents.${LEGACY_DOC_KEY[d.type]}`, d.file_key])) }, { session })
  await db.collection(DRAFTS).deleteMany({ _id: { $in: drafts.map((d) => d._id) } }, { session })
}
