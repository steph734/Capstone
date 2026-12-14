// Owner > Staff page.
//   GET   /api/staff?page&limit&status&branch&q&hiredFrom&hiredTo&sort   Employee list { items, total, page, pages, counts, branches }
//   PATCH /api/staff/:id                 edit one staff member (allowlisted fields only, audited)
//   GET   /api/staff/:id/documents       the documents, read only (no file bytes; open one through its signed link)
//   POST  /api/staff/:id/archive         { archived: true|false }
//   GET   /api/staff/:id/delete-check    { canDelete, reason, dependents }: may this archived staff member be deleted for good?
//   DELETE /api/staff/:id/permanent      { confirmName }  deletes an ARCHIVED staff member with no history, and their account
//   GET   /api/staff/applications?limit  the "For review" panel / modal { items, total, readyCount }
//   POST  /api/staff/applications/:id/approve         { dateHired, branchId? }  approve and hire
//   POST  /api/staff/applications/:id/request-upload  { type, note }            ask for a new upload of one document
//   POST  /api/staff/applications/:id/remind                                    remind about missing documents (once a day)
//
// Documents are not written here: the owner adds or replaces them through /api/owner/staff/:id/documents/:type.
import { ObjectId } from 'mongodb'
import { getMongo, getDb } from '../mongo.js'
import { requireSession } from '../session.js'
import { BRANCH_STAFF, branchScope } from '../branchScope.js'
import {
  DOC_TYPES, DOC_LABELS, LEGACY_DOC_KEY, STATUS, toId, httpError, auditStaff, fullName, assertCanManage, issueInvite, docsFor, appBase, deleteFile,
} from '../staffOnboarding.js'
import { sendAccountReadyEmail, sendReuploadRequestEmail, sendDocumentsReminderEmail, sendEmailChangedEmail } from '../staffOnboardingEmails.js'
import { staffRow, staffCounts, queryStaff, orderApplications, applicationStatus, validateStaffEdit, manilaDay, staffDependents, staffDeleteVerdict, isInvited } from '../staffDirectory.js'

const DECIDERS = ['Owner', 'Super Admin', 'Manager']
const EDITORS = ['Owner', 'Super Admin']
const ACTIVE_WINDOW_MS = 60 * 86400000
const CANCELLED = new Set(['cancelled', 'declined', 'rejected'])
const DAY = 86400000

const route = (fn) => async (req, res) => {
  try {
    await getMongo()
    const db = await getDb()
    return await fn(req, res, db)
  } catch (err) {
    if (err?.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.fields ? { fields: err.fields } : {}) })
    console.error('staff directory error:', err)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
const only = (method, req, res) => {
  if (req.method === method) return true
  res.setHeader('Allow', method)
  res.status(405).json({ error: 'Method not allowed' })
  return false
}

// A Manager may decide on applicants of their own branch; the Owner / Super Admin follow the usual clinic check.
async function assertCanDecide(db, user, employee) {
  if (user.role === 'Manager') {
    if (!user.branch_id || String(user.branch_id) !== String(employee.branch_id)) throw httpError(403, 'This applicant belongs to another branch.', 'FORBIDDEN_BRANCH')
    return
  }
  await assertCanManage(db, user, employee)
}

async function target(req, res, db, roles, check) {
  const ctx = await requireSession(req, res, { roles })
  if (!ctx) return null
  const id = toId(req.params.id)
  if (!id) throw httpError(400, 'Invalid staff id.')
  const employee = await db.collection('employees').findOne({ _id: id })
  if (!employee) throw httpError(404, 'Staff member not found.')
  await check(db, ctx.user, employee)
  return { ctx, employee }
}

// ── Employee list ─────────────────────────────────────────────────────────────

async function loadAll(db, scope) {
  const filter = scope ? { branch_id: scope } : {}
  const [employees, branches] = await Promise.all([
    db.collection('employees').find(filter).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1 } }).toArray(),
  ])
  const branchName = new Map(branches.map((b) => [String(b._id), b.branch_name]))
  const approved = employees.filter((e) => e.approved_at)
  const applicants = employees.filter((e) => !e.approved_at && e.status !== 'terminated')

  const userIds = approved.map((e) => e.user_id).filter(Boolean)
  const [users, appts] = await Promise.all([
    userIds.length ? db.collection('users').find({ _id: { $in: userIds } }, { projection: { is_verified: 1, must_change_password: 1 } }).toArray() : [],
    approved.length ? db.collection('appointments').find(
      { employee_id: { $in: approved.map((e) => e._id) }, patient_id: { $ne: null }, is_archived: { $ne: true }, session_date: { $gte: new Date(Date.now() - ACTIVE_WINDOW_MS) } },
      { projection: { employee_id: 1, patient_id: 1, status: 1 } },
    ).toArray() : [],
  ])
  const verified = new Map(users.map((u) => [String(u._id), Boolean(u.is_verified)]))
  const byId = new Map(users.map((u) => [String(u._id), u]))
  const caseload = new Map()
  for (const a of appts) {
    if (CANCELLED.has(String(a.status || '').toLowerCase())) continue
    const k = String(a.employee_id)
    if (!caseload.has(k)) caseload.set(k, new Set())
    caseload.get(k).add(String(a.patient_id))
  }
  const rows = approved.map((e) => staffRow(e, { branchName: branchName.get(String(e.branch_id)) || '', caseload: caseload.get(String(e._id))?.size || 0, verified: verified.get(String(e.user_id)) ?? true, invited: isInvited(e, byId.get(String(e.user_id))) }))
  return { employees, approved, applicants, rows, branches: branches.map((b) => ({ id: String(b._id), name: b.branch_name })).filter((b) => b.name), branchName }
}

export const staffList = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const ctx = await requireSession(req, res, { roles: BRANCH_STAFF })
  if (!ctx) return
  const all = await loadAll(db, branchScope(ctx.user, req))
  const out = queryStaff(all.rows, req.query || {})
  if (out.error) return res.status(400).json({ error: out.error })
  res.setHeader('Cache-Control', 'no-store')
  return res.json({ ...out, counts: staffCounts(all.rows, all.applicants.length), branches: all.branches.map((b) => b.name).sort(), branchList: all.branches })
})

// ── One staff member ──────────────────────────────────────────────────────────

const activePatients = async (db, empId) => {
  const rows = await db.collection('appointments').find(
    { employee_id: empId, patient_id: { $ne: null }, is_archived: { $ne: true }, session_date: { $gte: new Date(Date.now() - ACTIVE_WINDOW_MS) } },
    { projection: { patient_id: 1, status: 1 } },
  ).toArray()
  return new Set(rows.filter((a) => !CANCELLED.has(String(a.status || '').toLowerCase())).map((a) => String(a.patient_id))).size
}

async function rowFor(db, empId) {
  const e = await db.collection('employees').findOne({ _id: empId })
  const [branch, user] = await Promise.all([
    db.collection('branchs').findOne({ _id: e.branch_id }, { projection: { branch_name: 1 } }),
    db.collection('users').findOne({ _id: e.user_id }, { projection: { is_verified: 1, must_change_password: 1 } }),
  ])
  return staffRow(e, { branchName: branch?.branch_name || '', caseload: await activePatients(db, e._id), verified: user?.is_verified ?? true, invited: isInvited(e, user) })
}

export const staffItem = route(async (req, res, db) => {
  if (!only('PATCH', req, res)) return
  const t = await target(req, res, db, EDITORS, assertCanManage)
  if (!t) return
  const { ctx, employee } = t
  if (!employee.approved_at) throw httpError(409, 'This person is still an applicant. Review them in "For review".')

  const branches = await db.collection('branchs').find({}, { projection: { _id: 1 } }).toArray()
  const result = validateStaffEdit(req.body || {}, employee, { branchIds: branches.map((b) => String(b._id)) })
  if (result.error) throw Object.assign(httpError(result.status || 400, result.error), { fields: result.fields })
  const { set, changes, emailChanged } = result
  if (!changes.length) return res.json({ ok: true, unchanged: true, staff: await rowFor(db, employee._id) })

  const user = employee.user_id ? await db.collection('users').findOne({ _id: employee.user_id }) : null
  if (emailChanged && await db.collection('users').findOne({ email: set.email, _id: { $ne: user?._id } }, { projection: { _id: 1 } })) {
    throw Object.assign(httpError(409, 'That email is already registered.'), { fields: { email: 'That email is already registered.' } })
  }

  const now = new Date()
  const update = { ...set, updated_at: now }
  if (set.branch_id) update.branch_id = new ObjectId(set.branch_id)
  if (set.phone === null) { delete update.phone; }
  const ops = { $set: update }
  if (set.phone === null) ops.$unset = { phone: '' }
  const first = update.first_name ?? employee.first_name
  const last = update.last_name ?? employee.last_name
  // The audit entry is written first: if it fails the edit does not happen.
  await auditStaff(db, {
    user: ctx.user, ip: ctx.ip, action: 'staff_edited', staffId: employee._id,
    description: `Edited ${fullName(employee)}: ${changes.map((c) => c.field).join(', ')}.`,
    meta: { changes: changes.map((c) => ({ field: c.field, from: c.field === 'branch' ? String(c.from) : c.from, to: c.to })) },
  })
  await db.collection('employees').updateOne({ _id: employee._id }, ops)
  if (user) {
    const userSet = { updated_at: now }
    if (set.first_name || set.last_name) userSet.full_name = [first, employee.middle_name, last].filter(Boolean).join(' ')
    if (emailChanged) { userSet.email = set.email; userSet.email_reverify_required = true }
    await db.collection('users').updateOne({ _id: user._id }, { $set: userSet })
  }
  if (emailChanged) {
    const name = [first, last].join(' ')
    const oldEmail = user?.email || employee.email
    await Promise.all([
      sendEmailChangedEmail({ email: set.email, name, newEmail: set.email, oldEmail, toNew: true }),
      oldEmail && oldEmail !== set.email ? sendEmailChangedEmail({ email: oldEmail, name, newEmail: set.email, oldEmail, toNew: false }) : null,
    ].filter(Boolean)).catch((err) => console.error('email changed notice failed:', err.message))
  }
  return res.json({ ok: true, changes: changes.map((c) => c.field), staff: await rowFor(db, employee._id) })
})

export const staffArchive = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await target(req, res, db, EDITORS, assertCanManage)
  if (!t) return
  const { ctx, employee } = t
  const archived = req.body?.archived !== false
  if (employee.status === 'terminated') throw httpError(409, 'Terminated staff cannot be archived.')
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: archived ? 'staff_archived' : 'staff_restored', staffId: employee._id, description: `${archived ? 'Archived' : 'Restored'} ${fullName(employee)}.` })
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { archived, archived_at: archived ? new Date() : null, updated_at: new Date() } })
  return res.json({ ok: true, staff: await rowFor(db, employee._id) })
})

// Permanent delete. Only an archived staff member with no appointment / note / attendance / leave history. It removes the
// staff record, the sign-in account and sessions, documents and their files, invites, availability and notifications.
// The audit entry is written first: if it cannot be recorded, nothing is deleted.
export const staffDeleteCheck = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const t = await target(req, res, db, EDITORS, assertCanManage)
  if (!t) return
  res.setHeader('Cache-Control', 'no-store')
  return res.json(staffDeleteVerdict(t.employee, await staffDependents(db, t.employee._id)))
})

export const staffDelete = route(async (req, res, db) => {
  if (!only('DELETE', req, res)) return
  const t = await target(req, res, db, EDITORS, assertCanManage)
  if (!t) return
  const { ctx, employee } = t
  const name = fullName(employee)
  if (String(req.body?.confirmName || '').trim() !== name) throw Object.assign(httpError(422, 'Type the staff member\'s name exactly to confirm.', 'CONFIRM_NAME'), { fields: { confirmName: 'Type the name exactly.' } })
  const dependents = await staffDependents(db, employee._id)
  const verdict = staffDeleteVerdict(employee, dependents)
  if (!verdict.canDelete) return res.status(409).json({ error: verdict.reason, code: 'STAFF_NOT_DELETABLE', dependents })

  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_deleted', staffId: employee._id, description: `Permanently deleted archived staff member ${name}.`, meta: { role: employee.specialty || employee.position || null, archived_at: employee.archived_at || null } })
  const docs = await db.collection('staff_documents').find({ staff_id: employee._id }).toArray()
  const fileKeys = [...docs.map((d) => d.file_key), ...Object.values(employee.documents || {}), employee.profile_picture?.storage_key].filter(Boolean)
  const user = employee.user_id ? await db.collection('users').findOne({ _id: employee.user_id }, { projection: { role: 1, email: 1 } }) : null

  const gone = await db.collection('employees').deleteOne({ _id: employee._id, archived: true })
  if (!gone.deletedCount) return res.status(409).json({ error: 'This staff member changed. Reload and try again.', code: 'CHANGED' })
  await Promise.all([
    db.collection('staff_documents').deleteMany({ staff_id: employee._id }),
    db.collection('staff_invites').deleteMany({ staff_id: employee._id }),
    db.collection('therapist_availability').deleteMany({ therapist: employee._id }),
    // The sign-in account goes too, but only if it really is a therapist account.
    user && user.role === 'Therapist' ? Promise.all([
      db.collection('users').deleteOne({ _id: user._id }),
      db.collection('sessions').deleteMany({ user_id: user._id }),
      db.collection('user_profiles').deleteMany({ user_id: user._id }),
      db.collection('notifications').deleteMany({ recipient_email: String(user.email || '').toLowerCase() }),
    ]) : null,
  ])
  await Promise.all(fileKeys.map((k) => deleteFile(k)))
  return res.json({ ok: true, id: String(employee._id), name })
})

// Read-only documents of one staff member. Viewing goes through the signed-link routes (audited there).
export const staffDocuments = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const t = await target(req, res, db, BRANCH_STAFF, (d, u, e) => (u.role === 'Manager' ? assertCanDecide(d, u, e) : assertCanManage(d, u, e)))
  if (!t) return
  const { employee } = t
  const rows = await db.collection('staff_documents').find({ staff_id: employee._id }).toArray()
  const documents = DOC_TYPES.map((type) => {
    const r = rows.find((x) => x.type === type)
    const legacy = employee.documents?.[LEGACY_DOC_KEY[type]]
    const has = Boolean(r?.file_key || legacy)
    const state = !has ? 'Missing' : r?.status === 'replace_requested' ? 'Needs re-upload' : employee.approved_at ? 'Verified' : 'Pending'
    return {
      type, label: DOC_LABELS[type], status: state, uploadedAt: r?.uploaded_at ? manilaDay(r.uploaded_at) : employee.created_at && has ? manilaDay(employee.created_at) : null,
      uploadedBy: r?.file_key ? (r.uploaded_by_role && r.uploaded_by_role !== 'Therapist' ? 'Owner' : employee.first_name) : null,
      view: has ? (r?.file_key ? { method: 'POST', path: `/api/owner/staff/${employee._id}/documents/${type}/view` } : { method: 'GET', path: `/api/employees/${employee._id}/documents/${LEGACY_DOC_KEY[type]}/file` }) : null,
    }
  })
  res.setHeader('Cache-Control', 'no-store')
  return res.json({ documents, canUpload: EDITORS.includes(t.ctx.user.role) })
})

// ── Applications ("For review") ───────────────────────────────────────────────

async function applicationRows(db, applicants, branchName) {
  if (!applicants.length) return []
  const rows = await db.collection('staff_documents').find({ staff_id: { $in: applicants.map((e) => e._id) } }).toArray()
  const byStaff = new Map()
  for (const r of rows) { const k = String(r.staff_id); if (!byStaff.has(k)) byStaff.set(k, []); byStaff.get(k).push(r) }
  return applicants.map((e) => {
    const mine = byStaff.get(String(e._id)) || []
    const documents = DOC_TYPES.map((type) => {
      const r = mine.find((x) => x.type === type)
      const has = Boolean(r?.file_key || e.documents?.[LEGACY_DOC_KEY[type]])
      return {
        type, label: DOC_LABELS[type], received: has && r?.status !== 'replace_requested', reupload: r?.status === 'replace_requested', note: r?.status === 'replace_requested' ? r.replace_reason || '' : '',
        view: has ? (r?.file_key ? { method: 'POST', path: `/api/owner/staff/${e._id}/documents/${type}/view` } : { method: 'GET', path: `/api/employees/${e._id}/documents/${LEGACY_DOC_KEY[type]}/file` }) : null,
      }
    })
    const received = documents.filter((d) => d.received).length
    const status = applicationStatus(e, documents)
    const name = fullName(e)
    return {
      id: String(e._id), name, role: e.specialty || e.position || 'Therapist', branch: branchName.get(String(e.branch_id)) || '', branchId: e.branch_id ? String(e.branch_id) : '',
      employment: e.employment_type || '', email: e.email || '', phone: e.phone?.number ? `${e.phone.country_code || ''} ${e.phone.number}`.trim() : '',
      appliedOn: manilaDay(e.created_at || e.hired_at), status, documents, received, total: documents.length,
      missing: documents.filter((d) => !d.received && !d.reupload).length, reupload: documents.filter((d) => d.reupload).length,
      ready: status === 'documents_received' && received === documents.length,
      suggestedDate: manilaDay(new Date()),
      remindedAt: e.last_reminder_at || null,
    }
  })
}

async function applications(db, user, req) {
  const all = await loadAll(db, branchScope(user, req))
  const list = orderApplications(await applicationRows(db, all.applicants, all.branchName))
  return { list, total: list.length, readyCount: list.filter((a) => a.status === 'documents_received').length }
}

export const applicationList = route(async (req, res, db) => {
  if (!only('GET', req, res)) return
  const ctx = await requireSession(req, res, { roles: DECIDERS })
  if (!ctx) return
  const { list, total, readyCount } = await applications(db, ctx.user, req)
  const limit = Number.parseInt(req.query?.limit, 10)
  res.setHeader('Cache-Control', 'no-store')
  return res.json({ items: limit > 0 ? list.slice(0, limit) : list, total, readyCount })
})

const loadApplicant = async (req, res, db) => {
  const t = await target(req, res, db, DECIDERS, assertCanDecide)
  if (!t) return null
  if (t.employee.approved_at || t.employee.onboarding_status === STATUS.ACTIVE) throw httpError(409, 'This application was already decided.', 'ALREADY_DECIDED')
  return t
}

export const applicationApprove = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await loadApplicant(req, res, db)
  if (!t) return
  const { ctx, employee } = t

  // Server-side: all four documents must be on file, whatever the button looked like.
  const [row] = await applicationRows(db, [employee], new Map())
  if (!row.ready) throw httpError(409, 'All required documents must be received first.', 'NOT_READY')

  const today = manilaDay(new Date())
  const dateHired = String(req.body?.dateHired || today)
  const limit = manilaDay(new Date(Date.now() + 30 * DAY))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateHired) || Number.isNaN(new Date(`${dateHired}T00:00:00+08:00`).getTime())) throw httpError(400, 'Enter a valid hire date.')
  if (dateHired > limit) throw httpError(400, 'The hire date cannot be more than 30 days ahead.')
  if (dateHired < '2000-01-01') throw httpError(400, 'Enter a valid hire date.')

  let branchId = employee.branch_id
  if (req.body?.branchId && String(req.body.branchId) !== String(employee.branch_id)) {
    const b = toId(req.body.branchId) && await db.collection('branchs').findOne({ _id: toId(req.body.branchId) }, { projection: { _id: 1 } })
    if (!b) throw httpError(400, 'That branch does not exist.')
    if (ctx.user.role === 'Manager') throw httpError(403, 'Only the owner can move an applicant to another branch.', 'FORBIDDEN')
    branchId = b._id
  }

  const now = new Date()
  // Claim it first: if two people press Approve, only one wins and the other gets a 409.
  const claimed = await db.collection('employees').findOneAndUpdate(
    { _id: employee._id, approved_at: null },
    { $set: { status: 'active', onboarding_status: STATUS.ACTIVE, documents_status: 'approved', approved_at: now, hired_at: new Date(`${dateHired}T00:00:00+08:00`), branch_id: branchId, updated_at: now } },
  )
  if (!claimed) throw httpError(409, 'This application was already decided.', 'ALREADY_DECIDED')
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_application_approved', staffId: employee._id, description: `Approved ${fullName(employee)} (${row.role}); date hired ${dateHired}.`, meta: { date_hired: dateHired, branch_id: String(branchId) } })

  const user = employee.user_id ? await db.collection('users').findOne({ _id: employee.user_id }) : null
  if (user) await db.collection('users').updateOne({ _id: user._id }, { $set: { status: 'Active', is_verified: true, updated_at: now } })
  let oneTimeLink = null
  if (user?.must_change_password) {
    const { token } = await issueInvite(db, { employee, userId: user._id, email: user.email, createdBy: ctx.user._id })
    oneTimeLink = `${appBase(req)}/staff-invite?token=${encodeURIComponent(token)}`
  }
  try { await sendAccountReadyEmail({ email: user?.email || employee.email, name: fullName(employee), link: `${appBase(req)}/login`, oneTimeLink }) } catch (err) { console.error('approved email failed:', err.message) }
  return res.json({ ok: true, id: String(employee._id) })
})

export const applicationRequestUpload = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await loadApplicant(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  const type = String(req.body?.type || '')
  if (!DOC_TYPES.includes(type)) throw httpError(400, 'Choose which document needs a new upload.')
  const note = String(req.body?.note || '').trim().slice(0, 300)
  if (!note) throw httpError(400, 'Add a short note so they know what to fix.')
  const now = new Date()
  const legacy = employee.documents?.[LEGACY_DOC_KEY[type]]
  const r = await db.collection('staff_documents').updateOne(
    { staff_id: employee._id, type },
    { $set: { status: 'replace_requested', replace_reason: note, replace_requested_at: now, replace_requested_by: ctx.user._id }, $setOnInsert: { staff_id: employee._id, type, file_key: legacy || null, created_at: now } },
    { upsert: Boolean(legacy) },
  )
  if (!r.matchedCount && !r.upsertedCount) throw httpError(404, 'That document has not been uploaded yet.')
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { onboarding_status: STATUS.REUPLOAD, documents_status: 'pending', updated_at: now } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_document_replace_requested', staffId: employee._id, description: `Asked ${fullName(employee)} for a new ${DOC_LABELS[type]}: ${note}`, meta: { type } })
  const user = await db.collection('users').findOne({ _id: employee.user_id }, { projection: { email: 1 } })
  try { await sendReuploadRequestEmail({ email: user?.email || employee.email, name: fullName(employee), docLabel: DOC_LABELS[type], reason: note, signInUrl: `${appBase(req)}/login` }) } catch (err) { console.error('reupload email failed:', err.message) }
  return res.json({ ok: true })
})

export const applicationRemind = route(async (req, res, db) => {
  if (!only('POST', req, res)) return
  const t = await loadApplicant(req, res, db)
  if (!t) return
  const { ctx, employee } = t
  const [row] = await applicationRows(db, [employee], new Map())
  if (row.status === 'documents_received' && row.ready) throw httpError(409, 'All documents were received. There is nothing to remind.')
  if (employee.last_reminder_at && Date.now() - new Date(employee.last_reminder_at).getTime() < DAY) {
    throw httpError(429, 'A reminder was already sent in the last 24 hours.', 'RATE_LIMITED')
  }
  const now = new Date()
  const claimed = await db.collection('employees').findOneAndUpdate(
    { _id: employee._id, $or: [{ last_reminder_at: null }, { last_reminder_at: { $lt: new Date(now.getTime() - DAY) } }] },
    { $set: { last_reminder_at: now } },
  )
  if (!claimed) throw httpError(429, 'A reminder was already sent in the last 24 hours.', 'RATE_LIMITED')
  const user = await db.collection('users').findOne({ _id: employee.user_id }, { projection: { email: 1 } })
  await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_reminder_sent', staffId: employee._id, description: `Reminded ${fullName(employee)} to upload ${row.missing + row.reupload} document(s).` })
  try {
    await sendDocumentsReminderEmail({ email: user?.email || employee.email, name: fullName(employee), missing: row.documents.filter((d) => !d.received).map((d) => d.label), signInUrl: `${appBase(req)}/login` })
  } catch (err) {
    await db.collection('employees').updateOne({ _id: employee._id }, { $set: { last_reminder_at: employee.last_reminder_at || null } })
    throw httpError(502, 'We could not send the email. Try again in a moment.')
  }
  return res.json({ ok: true, remindedAt: now })
})
