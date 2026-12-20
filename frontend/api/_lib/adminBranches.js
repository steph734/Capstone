// Shared helpers for the Super Admin Branches routes: input validation,
// computed branch stats (therapists / patients / sessions are never stored on
// the branch — they are derived from employees + appointments) and the
// audit-trail write every create/edit/archive/review goes through.
import { ObjectId } from 'mongodb'
import { audit } from './noteAccess.js'
import { validateBilling, billingView } from './branchBilling.js'
import { inviteSummary } from './inviteSummary.js'

export const SERVICES = ['Speech', 'Occupational', 'Physical', 'Cognitive', 'Behavioral']
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const SUBMIT_STATUSES = ['Under review', 'Active']

export const str = (v) => (v == null ? '' : String(v).trim())
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Legacy rows used 'Inactive' / 'Review'; present them with the current names.
export function normalizeStatus(status) {
  if (status === 'Inactive') return 'Archived'
  if (status === 'Review') return 'Under review'
  return status || 'Active'
}

// Philippine numbers: mobile (09xx / +639xx) or landline with area code.
export function isPhPhone(value) {
  const s = str(value)
  if (!/^[\d\s()+-]+$/.test(s)) return false
  const digits = s.replace(/\D/g, '')
  if (digits.startsWith('63')) return digits.length >= 11 && digits.length <= 12
  if (digits.startsWith('0')) return digits.length >= 9 && digits.length <= 11
  return false
}

export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(v))

export function defaultHours() {
  const out = {}
  for (const d of DAYS) out[d] = { open: d !== 'sat' && d !== 'sun', from: '08:00', to: '17:00' }
  return out
}

function cleanHours(input) {
  if (!input || typeof input !== 'object') return null
  const out = {}
  for (const d of DAYS) {
    const h = input[d] || {}
    out[d] = { open: Boolean(h.open), from: str(h.from) || '08:00', to: str(h.to) || '17:00' }
  }
  return out
}

// Validates the editable branch fields. `draft` only requires a name, so an
// admin can save half-finished work at any step. Returns { fields, value }.
const ALLOWED_KEYS = ['name', 'city', 'province', 'street', 'phone', 'email', 'capacity', 'status', 'services', 'hours', 'owner', 'manager', 'draft', 'action', 'reason', 'tin', 'billingEmail', 'website', 'paymentInstructions', 'defaultInvoiceTerms']

export function validateBranchInput(body, { draft }) {
  const fields = {}
  for (const k of Object.keys(body || {})) if (!ALLOWED_KEYS.includes(k)) fields[k] = 'Unknown field.'
  const v = {
    branch_name: str(body.name),
    city: str(body.city),
    province: str(body.province),
    street: str(body.street),
    contact_number: str(body.phone),
    email: str(body.email).toLowerCase(),
    services: Array.isArray(body.services) ? [...new Set(body.services.map(str))].filter((s) => SERVICES.includes(s)) : [],
    hours: cleanHours(body.hours),
  }
  // `address` is REQUIRED by the live collection validator: keep it in step with street / city / province.
  v.address = [v.street, v.city, v.province].filter(Boolean).join(', ')
  const billing = validateBilling(body)
  Object.assign(fields, billing.fields)
  Object.assign(v, billing.value) // blank -> undefined (omitted on insert, unset on update)
  const capRaw = body.capacity
  v.therapist_capacity = capRaw === '' || capRaw == null ? null : Number(capRaw)

  if (!v.branch_name) fields.name = 'Branch name is required.'
  else if (v.branch_name.length > 80) fields.name = 'Keep the name under 80 characters.'

  if (v.contact_number && !isPhPhone(v.contact_number)) fields.phone = 'Use a Philippine number, e.g. 0917 123 4567 or (033) 000 0000.'
  if (v.email && !isEmail(v.email)) fields.email = 'Enter a valid email address.'
  if (v.therapist_capacity != null && (!Number.isInteger(v.therapist_capacity) || v.therapist_capacity < 1 || v.therapist_capacity > 500)) {
    fields.capacity = 'Capacity must be a whole number from 1 to 500.'
  }
  if (v.hours) {
    for (const d of DAYS) {
      const h = v.hours[d]
      if (h.open && !(/^\d{2}:\d{2}$/.test(h.from) && /^\d{2}:\d{2}$/.test(h.to) && h.from < h.to)) {
        fields[`hours.${d}`] = 'Closing time must be after opening time.'
      }
    }
  }

  if (!draft) {
    if (!v.city) fields.city = 'City or municipality is required.'
    if (!v.province) fields.province = 'Choose a province.'
    if (!v.street) fields.street = 'Street address is required.'
    if (!v.contact_number) fields.phone = fields.phone || 'Contact number is required.'
    if (v.therapist_capacity == null) fields.capacity = fields.capacity || 'Therapist capacity is required.'
    if (!v.services.length) fields.services = 'Select at least one service.'
    if (!v.hours || !DAYS.some((d) => v.hours[d].open)) fields.hours = 'Open at least one day.'
  }
  return { fields, value: v }
}

export function fullAddress(b) {
  const parts = [b.street, b.city, b.province].filter(Boolean)
  return parts.length ? parts.join(', ') : b.address || ''
}

// What still stands between a branch and going live.
export function missingRequirements(b, hasPerson) {
  const missing = []
  if (!hasPerson) missing.push(b.is_main === true ? 'Branch owner' : 'Branch manager')
  if (!b.contact_number) missing.push('Contact number')
  if (!(b.services || []).length) missing.push('Services offered')
  if (!b.hours) missing.push('Operating hours')
  return missing
}

// Per-branch therapists / patients / sessions-this-month, all derived.
export async function loadBranchStats(db, range = null) {
  const employees = await db.collection('employees')
    .find({ branch_id: { $ne: null } }, { projection: { branch_id: 1, status: 1 } }).toArray()
  const branchOfEmployee = new Map()
  const stats = new Map()
  const get = (id) => {
    if (!stats.has(id)) stats.set(id, { therapists: 0, patients: new Set(), sessions: 0 })
    return stats.get(id)
  }
  for (const e of employees) {
    const id = String(e.branch_id)
    branchOfEmployee.set(String(e._id), id)
    if (e.status === 'active' || e.status === 'on_leave') get(id).therapists += 1
  }

  // Sessions are counted in `range` ({ from, to } as YYYY-MM-DD strings) or, by default, this month.
  const month = new Date().toISOString().slice(0, 7)
  const day = { $substrBytes: [{ $toString: '$session_date' }, 0, 10] }
  const inRange = range
    ? { $and: [{ $gte: [day, range.from] }, { $lte: [day, range.to] }] }
    : { $eq: [{ $substrBytes: [{ $toString: '$session_date' }, 0, 7] }, month] }
  const rows = await db.collection('appointments').aggregate([
    { $match: { employee_id: { $ne: null }, patient_id: { $ne: null }, status: { $nin: ['Cancelled', 'Declined', 'Rejected'] } } },
    {
      $group: {
        _id: { e: '$employee_id', p: '$patient_id' },
        sessions: { $sum: { $cond: [inRange, 1, 0] } },
      },
    },
  ]).toArray()
  for (const r of rows) {
    const branchId = branchOfEmployee.get(String(r._id.e))
    if (!branchId) continue
    const s = get(branchId)
    s.patients.add(String(r._id.p))
    s.sessions += r.sessions
  }
  return stats
}

// The main branch needs its Owner, every other branch a Manager who has accepted.
export const hasPerson = (b) => Boolean(b.is_main === true ? b.owner_user_id || b.owner_id : b.manager_user_id)
const person = (u) => (u ? { id: String(u._id), name: u.full_name, email: u.email, pending: false } : null)

// `people` is the map from loadPeople().
export function serializeBranch(b, { stats, people = new Map() }) {
  const isMain = b.is_main === true
  const owner = isMain ? people.get(String(b.owner_user_id || b.owner_id)) : null
  const manager = isMain ? null : people.get(String(b.manager_user_id))
  const s = stats?.get(String(b._id)) || { therapists: 0, patients: new Set(), sessions: 0 }
  const status = normalizeStatus(b.status)
  return {
    id: String(b._id),
    name: b.branch_name,
    status,
    city: b.city || '',
    province: b.province || '',
    street: b.street || '',
    address: fullAddress(b),
    phone: b.contact_number || '',
    email: b.email || '',
    capacity: b.therapist_capacity ?? null,
    ...billingView(b),
    services: b.services || [],
    hours: b.hours || null,
    therapists: s.therapists,
    patients: s.patients.size,
    sessionsThisMonth: s.sessions,
    isMain,
    owner: person(owner),
    manager: person(manager),
    managerInvite: isMain || manager ? null : inviteSummary(b.manager_invite), // never the token hash
    secretary: b.secretary?.employee_id ? { employeeId: String(b.secretary.employee_id), userId: String(b.secretary.user_id), name: people.get(String(b.secretary.user_id))?.full_name || 'Secretary', assignedAt: b.secretary.assigned_at || null } : null,
    paymentVerification: b.payment_verification === 'secretary_and_owner' ? 'secretary_and_owner' : 'secretary_only',
    needsManager: !isMain && !manager && status !== 'Archived',
    missing: status === 'Under review' || status === 'Draft' ? missingRequirements(b, hasPerson(b)) : [],
    declineReason: b.decline_reason || '',
    submittedAt: b.submitted_at || null,
    createdAt: b.created_at || (b._id.getTimestamp ? b._id.getTimestamp() : null),
  }
}

// What still depends on a branch. Permanent deletion is refused while any of this exists: it would orphan the therapists'
// records and the appointment history (and through them the patients' history), which cannot be rebuilt.
export async function branchDependents(db, branchId) {
  const therapists = await db.collection('employees').find({ branch_id: branchId }, { projection: { _id: 1 } }).toArray()
  const ids = therapists.map((e) => e._id)
  const [appointments, managers, leaveRequests] = await Promise.all([
    ids.length ? db.collection('appointments').countDocuments({ employee_id: { $in: ids } }) : 0,
    db.collection('users').countDocuments({ branch_id: branchId }),
    db.collection('leave_request').countDocuments({ branch_id: branchId }),
  ])
  return { therapists: ids.length, appointments, managers, leaveRequests }
}

// Can this branch be deleted for good? Only an archived, non-main branch with nothing linked to it.
export function deleteVerdict(branch, dependents) {
  const archived = normalizeStatus(branch.status) === 'Archived'
  const linked = Object.values(dependents).some((n) => n > 0)
  let reason = ''
  if (!archived) reason = 'Only an archived branch can be deleted permanently.'
  else if (branch.is_main) reason = 'The main branch cannot be deleted.'
  else if (linked) reason = 'This branch still has therapists or appointment history linked to it. Deleting it would erase that history.'
  return { canDelete: !reason, reason, dependents }
}

// Writes the action to `auditlogs` (the app's insert-only trail, throws if it cannot be recorded), which feeds the Super
// Admin Audit Logs page.
export async function auditBranch(ctx, action, branch, description, extra = {}) {
  const meta = { branch_id: String(branch._id), branch_name: branch.branch_name, ...extra }
  await audit(ctx.db, { user: ctx.user, action, ip: ctx.ip, meta, description })
}

// Step 2 of the modal: either an existing Owner account or an email to invite.
// Returns { owner_id, owner_invite_email } or { error }.
export async function resolveOwner(db, owner) {
  if (!owner) return { owner_id: null, owner_invite_email: '' }
  if (owner.id) {
    if (!ObjectId.isValid(owner.id)) return { error: 'Choose a valid owner.' }
    const u = await db.collection('users').findOne({ _id: new ObjectId(owner.id), role: 'Owner', is_archived: { $ne: true } })
    if (!u) return { error: 'That owner account no longer exists.' }
    return { owner_id: u._id, owner_invite_email: '' }
  }
  const email = str(owner.inviteEmail).toLowerCase()
  if (!email) return { owner_id: null, owner_invite_email: '' }
  if (!isEmail(email)) return { error: 'Enter a valid email address to invite.' }
  const existing = await db.collection('users').findOne({ email })
  if (existing) {
    if (existing.role !== 'Owner') return { error: 'That email belongs to a non-owner account.' }
    return { owner_id: existing._id, owner_invite_email: '' }
  }
  return { owner_id: null, owner_invite_email: email }
}

export const loadPeople = (db, branches) => loadOwners(db, branches.flatMap((b) => [b.owner_user_id, b.owner_id, b.manager_user_id, b.secretary?.user_id]))

export async function loadOwners(db, ids) {
  const list = [...new Set(ids.filter(Boolean).map(String))]
  if (!list.length) return new Map()
  const users = await db.collection('users')
    .find({ _id: { $in: list.map((i) => new ObjectId(i)) } }, { projection: { full_name: 1, email: 1 } }).toArray()
  return new Map(users.map((u) => [String(u._id), u]))
}

export async function branchNameTaken(Branch, name, excludeId) {
  const q = { branch_name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } }
  if (excludeId) q._id = { $ne: excludeId }
  return Boolean(await Branch.exists(q))
}
