// GET /api/employees -> list (newest first, branch + account status populated)
// POST /api/employees -> create a hire (User + Employee + GridFS documents)
//
// Ported from backend/routes/employees.js so the owner's Staff page works on
// the deployed Vercel site instead of only on a machine running that
// Express server locally (see http://localhost:5000 fallback bug).
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import multer from 'multer'
import { getMongo } from '../mongo.js'
import { User } from '../models/user.js'
import { Employee } from '../models/employee.js'
import { Branch } from '../models/branch.js'
import { sendApplicationReceivedEmail } from '../employeeEmails.js'
import { requireSession } from '../session.js'
import { BRANCH_STAFF, branchScope } from '../branchScope.js'
import { DOC_TYPES, assertCanManage, appBase, attachDrafts, auditStaff, findDrafts } from '../staffOnboarding.js'
import { sendStaffLogin } from '../staffLogin.js'
import { summariesFor } from '../attendanceSummary.js'

const DOC_KEYS = ['ptr', 'prc', 'diploma', 'id']
const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'])
const PHOTO_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png'])
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per file
  fileFilter: (req, file, cb) => cb(null, file.fieldname === 'photo' ? PHOTO_MIME.has(file.mimetype) : ALLOWED_MIME.has(file.mimetype)),
})
const uploadDocFields = upload.fields([
  ...DOC_KEYS.map((key) => ({ name: key, maxCount: 1 })),
  { name: 'photo', maxCount: 1 },
])

function runUpload(req, res) {
  return new Promise((resolve, reject) => {
    uploadDocFields(req, res, (err) => {
      if (!err) return resolve()
      if (err instanceof multer.MulterError) {
        reject(Object.assign(new Error(err.code === 'LIMIT_FILE_SIZE' ? 'One of your files is too large (max 5MB each).' : `Upload error: ${err.message}`), { status: 400 }))
      } else {
        reject(Object.assign(new Error('Could not process the uploaded files.'), { status: 400 }))
      }
    })
  })
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const GENDER_MAP = { Male: 'male', Female: 'female', 'Prefer not to say': 'prefer_not_to_say' }
// Atlas's `employees` collection validator requires these exact capitalized
// values for `employment_type` — must match, not the lowercase-hyphenated
// style used for `status`/`gender` below.
const EMPLOYMENT_MAP = { 'Full-time': 'Full-time', 'Part-time': 'Part-time', Contract: 'Contract', Locum: 'Locum' }

// "Jade Ann Dela Cruz Tan" -> { first_name: 'Jade', middle_name: 'Ann Dela Cruz', last_name: 'Tan' }
function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { first_name: '', middle_name: '', last_name: '' }
  if (parts.length === 1) return { first_name: parts[0], middle_name: '', last_name: '' }
  if (parts.length === 2) return { first_name: parts[0], middle_name: '', last_name: parts[1] }
  return { first_name: parts[0], middle_name: parts.slice(1, -1).join(' '), last_name: parts[parts.length - 1] }
}

async function uniqueUsername(base) {
  const clean = (base || 'staff').replace(/[^a-z0-9._-]/gi, '') || 'staff'
  let candidate = clean
  let n = 1
  while (await User.exists({ username: candidate })) candidate = `${clean}${n++}`
  return candidate
}

async function handleList(req, res, scope = null) {
  const employees = await Employee.find(scope ? { branch_id: scope } : {})
    .sort({ created_at: -1 })
    .populate('branch_id', 'branch_name')
    .populate('user_id', 'is_verified')
    .lean()
  // Added field (nothing removed): month-to-date attendance for the Staff page. A failure here must not break the list.
  try {
    const sums = await summariesFor(employees)
    for (const e of employees) e.attendance_summary = sums.get(String(e._id)) || null
  } catch (err) { console.error('attendance summary failed:', err.message) }
  return res.json({ employees })
}

async function handleCreate(req, res, ctx) {
  await runUpload(req, res)

  const body = req.body || {}
  const fullName = String(body.name || '').trim()
  const email = String(body.email || '').trim().toLowerCase()
  const branchId = String(body.branchId || '').trim()
  const position = String(body.position || body.specialty || '').trim()
  const hiredAt = body.hiredAt ? new Date(body.hiredAt) : null
  const employeeId = String(body.employeeId || '').trim()
  // Add New Staff step 3: the hire uploads their own documents after signing in with a one-time link, so none are
  // sent here. The account stays 'Invited' (setup modal only) until the Owner finishes "Review & add".
  const selfUpload = String(body.selfUpload || '') === 'true'
  // "I will upload them": the four files are already stored as this owner's drafts; the account is created active.
  const byOwner = String(body.documentsBy || '') === 'owner'
  const draftId = String(body.draftId || '')

  if (!fullName || !email || !branchId || !position || !hiredAt || Number.isNaN(hiredAt.getTime()) || !employeeId) {
    return res.status(400).json({ error: 'Name, email, branch, position, hire date, and employee ID are required.' })
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' })
  }
  if (!mongoose.isValidObjectId(branchId)) {
    return res.status(400).json({ error: 'Invalid branch.' })
  }

  const branch = await Branch.findById(branchId).lean()
  if (!branch) return res.status(400).json({ error: 'That branch no longer exists.' })

  const clash = await User.findOne({ email }).lean()
  if (clash) return res.status(409).json({ error: 'That email is already registered.' })
  if (selfUpload || byOwner) await assertCanManage(mongoose.connection.db, ctx.user, { branch_id: branch._id })
  const drafts = draftId ? await findDrafts(mongoose.connection.db, { draftId, ownerId: ctx.user._id }) : []
  if (byOwner) {
    if (!DOC_TYPES.every((t) => drafts.some((d) => d.type === t))) return res.status(409).json({ error: 'Upload all 4 documents first. Uploads are kept for 24 hours.' })
    return createByOwner(req, res, ctx, { body, fullName, email, branch, position, hiredAt, employeeId, drafts })
  }

  let user
  try {
    const username = await uniqueUsername(email.split('@')[0])
    // Staff sign in later via an invite/reset flow — this hash is never
    // handed out. Hashed with SHA-256 before bcrypt, same as every password
    // a browser sends us (login/signup/reset all pre-hash client-side).
    const tempPassword = crypto.randomBytes(12).toString('base64url')
    const tempPasswordDigest = crypto.createHash('sha256').update(tempPassword).digest('hex')
    const password_hash = await bcrypt.hash(tempPasswordDigest, 10)
    user = await User.create({
      full_name: fullName,
      username,
      email,
      role: 'Therapist',
      password: password_hash,
      is_verified: false,
      status: selfUpload ? 'Invited' : 'Active',
    })
    // Not in the Mongoose schema, so set it with the driver: first sign-in must choose a new password.
    if (selfUpload) await mongoose.connection.db.collection('users').updateOne({ _id: user._id }, { $set: { must_change_password: true } })
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({ error: 'That email or username is already registered.' })
    }
    throw err
  }

  const doc = {
    user_id: user._id,
    ...employeeFields({ body, fullName, email, branch, position, hiredAt, employeeId }),
    status: 'for_review',
    ...(selfUpload ? { onboarding_status: 'invited', documents_status: 'pending', documents_uploaded_by: 'employee' } : {}),
  }

  const files = req.files || {}
  const missing = selfUpload ? [] : DOC_KEYS.filter((key) => !files[key]?.[0])
  if (missing.length) {
    await User.deleteOne({ _id: user._id }).catch(() => {})
    return res.status(400).json({ error: `Please upload PDF/JPG/PNG files (under 5MB) for: ${missing.join(', ')}.` })
  }

  let employee
  try {
    employee = await Employee.create(doc)
  } catch (err) {
    await User.deleteOne({ _id: user._id }).catch(() => {})
    throw err
  }

  try {
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'staff_documents' })
    const documents = {}
    // The four documents upload in parallel (one after another was slow enough to hit the serverless time limit).
    await Promise.all((selfUpload ? [] : DOC_KEYS).map(async (key) => {
      const file = files[key][0]
      const fileId = new mongoose.Types.ObjectId()
      await new Promise((resolve, reject) => {
        const uploadStream = bucket.openUploadStreamWithId(fileId, file.originalname, { metadata: { contentType: file.mimetype } })
        uploadStream.on('error', reject)
        uploadStream.on('finish', resolve)
        uploadStream.end(file.buffer)
      })
      documents[key] = fileId.toString()
    }))
    if (!selfUpload) employee.documents = documents

    const photoFile = files.photo?.[0]
    if (photoFile) {
      const photoFileId = new mongoose.Types.ObjectId()
      await new Promise((resolve, reject) => {
        const uploadStream = bucket.openUploadStreamWithId(photoFileId, photoFile.originalname, { metadata: { contentType: photoFile.mimetype } })
        uploadStream.on('error', reject)
        uploadStream.on('finish', resolve)
        uploadStream.end(photoFile.buffer)
      })
      employee.profile_picture = {
        storage_key: photoFileId.toString(),
        url: `/api/employees/${employee._id}/photo`,
        uploaded_at: new Date(),
      }
    }

    await employee.save()
  } catch (err) {
    await Employee.deleteOne({ _id: employee._id }).catch(() => {})
    await User.deleteOne({ _id: user._id }).catch(() => {})
    console.error('upload employee documents error:', err)
    return res.status(500).json({ error: 'Could not save the uploaded documents. Please try again.' })
  }

  // Documents the owner had already uploaded before switching to "they upload them": only the rest are asked for.
  if (selfUpload && drafts.length) await attachDrafts(mongoose.connection.db, { drafts, employeeId: employee._id, owner: ctx.user, verified: false })

  // Self-upload hires get the sign-in link from POST /api/owner/staff/:id/invite next (no "application received" mail).
  if (selfUpload) return res.status(201).json({ success: true, employee, user: user.toSafeJSON() })

  await User.updateOne({ _id: user._id }, { $set: { is_verified: true } })
  user.is_verified = true

  try {
    // The confirmation email must never keep the owner waiting: give it 6 seconds, then carry on.
    await Promise.race([
      sendApplicationReceivedEmail({ email, name: fullName }),
      new Promise((resolve) => setTimeout(resolve, 6000)),
    ])
  } catch (err) {
    console.error('send application received email error:', err)
  }

  return res.status(201).json({ success: true, employee, user: user.toSafeJSON() })
}

// The employee record's own fields, from the wizard's form.
function employeeFields({ body, fullName, email, branch, position, hiredAt, employeeId }) {
  const { first_name, middle_name, last_name } = splitName(fullName)
  const doc = { branch_id: branch._id, first_name, middle_name, last_name, position, hired_at: hiredAt, email, employee_id: employeeId }
  if (body.phoneCode && body.phone) doc.phone = { country_code: String(body.phoneCode), number: String(body.phone) }
  if (body.dob) {
    const d = new Date(body.dob)
    if (!Number.isNaN(d.getTime())) doc.dob = d
  }
  if (body.gender) doc.gender = GENDER_MAP[body.gender] || String(body.gender).toLowerCase()
  if (body.address) doc.address = String(body.address).trim()
  if (body.emergencyContact) doc.emergency_contact = String(body.emergencyContact).trim()
  if (body.emergencyCode && body.emergencyPhone) doc.emergency_phone = `${body.emergencyCode} ${body.emergencyPhone}`
  if (body.specialty) doc.specialty = String(body.specialty).trim()
  if (body.prcNumber) doc.prc_number = String(body.prcNumber).trim()
  if (body.experience !== undefined && body.experience !== '') {
    const n = Number(body.experience)
    if (!Number.isNaN(n)) doc.experience = n
  }
  if (body.employment) doc.employment_type = EMPLOYMENT_MAP[body.employment] || String(body.employment).toLowerCase()
  if (body.licenseExpiry) {
    const d = new Date(body.licenseExpiry)
    if (!Number.isNaN(d.getTime())) doc.license_expiry = d
  }
  return doc
}

// Owner uploaded the documents: user, employee and the 4 documents are written in one transaction, then the
// login-only e-mail is sent. A failed e-mail keeps the record (the Staff list offers "Resend login").
async function createByOwner(req, res, ctx, input) {
  const db = mongoose.connection.db
  const { fullName, email, drafts } = input
  const employeeObjectId = new mongoose.Types.ObjectId()
  const fields = employeeFields(input)
  const username = await uniqueUsername(email.split('@')[0])
  // A random password nobody sees; the real temporary one is made when the e-mail is sent.
  const password = await bcrypt.hash(crypto.randomBytes(32).toString('base64url'), 10)

  const photoFile = req.files?.photo?.[0]
  if (photoFile) {
    const fileId = new mongoose.Types.ObjectId()
    const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: 'staff_documents' })
    await new Promise((resolve, reject) => {
      const up = bucket.openUploadStreamWithId(fileId, photoFile.originalname, { metadata: { contentType: photoFile.mimetype } })
      up.on('error', reject); up.on('finish', resolve); up.end(photoFile.buffer)
    })
    fields.profile_picture = { storage_key: fileId.toString(), url: `/api/employees/${employeeObjectId}/photo`, uploaded_at: new Date() }
  }

  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_added_with_documents', staffId: employeeObjectId, description: `Added ${fullName} with the 4 documents uploaded by the owner.` })

  const session = await mongoose.connection.getClient().startSession()
  let user
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      const users = await User.create([{ full_name: fullName, username, email, role: 'Therapist', password, is_verified: true, status: 'Active' }], { session })
      user = users[0]
      await db.collection('users').updateOne({ _id: user._id }, { $set: { must_change_password: true } }, { session })
      await Employee.create([{ _id: employeeObjectId, user_id: user._id, ...fields, status: 'active', onboarding_status: 'active', documents_status: 'complete', documents_uploaded_by: 'owner', approved_at: now }], { session })
      await attachDrafts(db, { drafts, employeeId: employeeObjectId, owner: ctx.user, verified: true, session })
    })
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: 'That email or username is already registered.' })
    throw err
  } finally {
    await session.endSession()
  }

  let emailSent = true
  try {
    const record = await db.collection('employees').findOne({ _id: employeeObjectId })
    await sendStaffLogin(db, { employee: record, user: { _id: user._id, must_change_password: true }, email, createdBy: ctx.user._id, base: appBase(req) })
  } catch (err) {
    console.error('staff login email failed:', err.message)
    emailSent = false
  }
  return res.status(201).json({ success: true, employee: await Employee.findById(employeeObjectId).lean(), emailSent })
}

export default async function handler(req, res) {
  try {
    await getMongo()
    // Staff records hold IDs, phone numbers and documents: Owner / Super Admin only.
    const ctx = await requireSession(req, res, { roles: req.method === 'GET' ? BRANCH_STAFF : ['Owner', 'Super Admin'] })
    if (!ctx) return
    if (req.method === 'GET') return await handleList(req, res, branchScope(ctx.user, req))
    if (req.method === 'POST') return await handleCreate(req, res, ctx)
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (err) {
    if (err?.status === 400) return res.status(400).json({ error: err.message })
    console.error('employees collection error:', err)
    if (err.status === 403) return res.status(403).json({ error: err.message, code: err.code })
    return res.status(500).json({ error: req.method === 'GET' ? 'Could not load employees.' : 'Could not save the employee record.' })
  }
}
