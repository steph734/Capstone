// Branch secretary: one staff member per branch who checks that parents paid the right amount (GCash / Maya / GoTyme).
// Stored on the branch (branchs.secretary + branchs.payment_verification); `employees` is never changed, so there is one
// source of truth and removing the secretary needs no clean-up elsewhere.
//   secretary: { employee_id, user_id, assigned_by, assigned_at } | absent
//   payment_verification: 'secretary_only' (default) | 'secretary_and_owner'
// No secretary -> the Owner (and the branch Manager) verify payments exactly as before.
import { ObjectId } from 'mongodb'
import { sendEmail } from './brevo.js'
import { auditBranch } from './adminBranches.js'

export class SecretaryError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}

export const MODES = ['secretary_only', 'secretary_and_owner']
export const modeOf = (branch) => (branch?.payment_verification === 'secretary_and_owner' ? 'secretary_and_owner' : 'secretary_only')

const isId = (s) => /^[a-f0-9]{24}$/i.test(String(s || ''))
const lower = (v) => String(v || '').trim().toLowerCase()
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fullName = (e) => [e?.first_name, e?.last_name].filter(Boolean).join(' ').trim() || e?.name || 'Staff member'
const ELIGIBLE = ['active']

export async function findBranch(db, id) {
  const branch = isId(id) ? await db.collection('branchs').findOne({ _id: new ObjectId(String(id)) }) : null
  if (!branch) throw new SecretaryError(404, 'NOT_FOUND', 'Branch not found.')
  return branch
}

// The login account of a staff member: employees.user_id, else the account with the same email.
async function userOf(db, employee) {
  if (employee.user_id) { const u = await db.collection('users').findOne({ _id: employee.user_id }); if (u) return u }
  return employee.email ? db.collection('users').findOne({ email: lower(employee.email) }) : null
}

/* ───────── who is secretary of what (read on every request, never cached in a token, so changes apply at once) ───────── */
export async function branchOfSecretary(db, user) {
  if (!user?._id) return null
  const branch = await db.collection('branchs').findOne({ 'secretary.user_id': user._id, status: { $ne: 'Archived' } })
  return branch || null
}

// What the browser needs about the secretary of one branch (no ids of other branches, no contact details).
export async function secretaryView(db, branch) {
  const s = branch?.secretary
  if (!s?.employee_id) return null
  const [emp, by] = await Promise.all([
    db.collection('employees').findOne({ _id: s.employee_id }, { projection: { first_name: 1, last_name: 1, specialty: 1, position: 1, status: 1, branch_id: 1 } }),
    s.assigned_by ? db.collection('users').findOne({ _id: s.assigned_by }, { projection: { full_name: 1, name: 1 } }) : null,
  ])
  return {
    employeeId: String(s.employee_id), userId: String(s.user_id), name: emp ? fullName(emp) : 'Secretary', role: emp?.position || 'Therapist', specialty: emp?.specialty || '',
    status: emp?.status || 'active', assignedAt: s.assigned_at || null, assignedByName: by?.full_name || by?.name || 'the Owner',
  }
}

/* ───────── picking ───────── */
export async function candidates(db, branch) {
  const [staff, branches, manager] = await Promise.all([
    db.collection('employees').find({}, { projection: { first_name: 1, last_name: 1, email: 1, user_id: 1, branch_id: 1, status: 1, specialty: 1, position: 1 } }).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1, secretary: 1 } }).toArray(),
    branch.manager_user_id ? db.collection('users').findOne({ _id: branch.manager_user_id }, { projection: { full_name: 1, email: 1 } }) : null,
  ])
  const nameOf = new Map(branches.map((b) => [String(b._id), b.branch_name]))
  const secretaryAt = new Map(branches.filter((b) => b.secretary?.employee_id).map((b) => [String(b.secretary.employee_id), b.branch_name]))
  const out = []
  for (const e of staff) {
    if (!ELIGIBLE.includes(e.status)) continue
    const here = String(e.branch_id) === String(branch._id)
    const current = String(branch.secretary?.employee_id || '') === String(e._id)
    const elsewhere = secretaryAt.get(String(e._id))
    const state = current ? 'current' : !here ? 'other_branch' : elsewhere ? 'secretary_elsewhere' : 'available'
    out.push({ id: String(e._id), name: fullName(e), role: e.position || 'Therapist', specialty: e.specialty || '', branchName: nameOf.get(String(e.branch_id)) || '', state })
  }
  if (manager) out.push({ id: `manager:${manager._id}`, name: manager.full_name || manager.email, role: 'Branch manager', specialty: '', branchName: branch.branch_name, state: 'manager' })
  const rank = ['current', 'available', 'manager', 'secretary_elsewhere', 'other_branch']
  return out.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state) || a.name.localeCompare(b.name))
}

/* ───────── notices (best effort: a failed notice never undoes the change) ───────── */
async function tell(db, email, title, body, link = '/therapist/payments') {
  if (!email) return
  try { await db.collection('notifications').insertOne({ recipient_email: lower(email), type: 'branch', title, body, link, read: false, created_at: new Date() }) } catch (err) { console.error('secretary notice (in-app) failed:', err.message) }
  try { await sendEmail({ to: email, subject: title, html: `<p>${esc(body)}</p>`, plain: body }) } catch (err) { console.error('secretary notice email failed:', err.message) }
}

/* ───────── assign / change / remove ───────── */
// body: { employeeId: string | null, mode?: 'secretary_only' | 'secretary_and_owner' }
export async function saveSecretary(ctx, branch, { employeeId, mode } = {}) {
  const { db, user } = ctx
  if (employeeId === undefined) employeeId = branch.secretary?.employee_id ? String(branch.secretary.employee_id) : null // only the mode is being changed
  if (branch.status === 'Archived') throw new SecretaryError(409, 'BRANCH_ARCHIVED', 'Restore this branch first.')
  const nextMode = mode === undefined ? modeOf(branch) : mode
  if (!MODES.includes(nextMode)) throw new SecretaryError(422, 'INVALID_MODE', 'Choose who can verify payments.')
  const now = new Date()
  const old = branch.secretary?.employee_id ? await db.collection('employees').findOne({ _id: branch.secretary.employee_id }) : null
  const oldUser = old ? await userOf(db, old) : null

  if (employeeId === null || employeeId === '') {
    if (!branch.secretary) { // only the mode may have changed
      if (nextMode !== modeOf(branch)) await db.collection('branchs').updateOne({ _id: branch._id }, { $set: { payment_verification: nextMode, updated_at: now } })
      return { changed: false, secretary: null }
    }
    await db.collection('branchs').updateOne({ _id: branch._id }, { $unset: { secretary: '' }, $set: { payment_verification: nextMode, updated_at: now } })
    await auditBranch(ctx, 'branch_secretary_removed', branch, `Removed ${old ? fullName(old) : 'the secretary'} as secretary of "${branch.branch_name}".`, { previous_employee_id: String(branch.secretary.employee_id) })
    await tell(db, oldUser?.email || old?.email, `You are no longer secretary of ${branch.branch_name}`, `You can no longer verify payments for ${branch.branch_name}. Payments waiting for a check now go to the Owner.`, '/therapist/dashboard')
    return { changed: true, secretary: null }
  }

  if (!isId(employeeId)) throw new SecretaryError(422, 'INVALID_SECRETARY', 'Choose a staff member of this branch.')
  const emp = await db.collection('employees').findOne({ _id: new ObjectId(String(employeeId)) })
  if (!emp || !ELIGIBLE.includes(emp.status) || emp.is_archived) throw new SecretaryError(422, 'INVALID_SECRETARY', 'Choose an active staff member of this branch.')
  if (String(emp.branch_id) !== String(branch._id)) throw new SecretaryError(422, 'OTHER_BRANCH', `${fullName(emp)} works at another branch. A secretary must belong to this branch.`)
  const login = await userOf(db, emp)
  if (!login || login.is_archived) throw new SecretaryError(422, 'NO_ACCOUNT', `${fullName(emp)} has no login account yet.`)
  if (login.role === 'Manager' || String(branch.manager_user_id || '') === String(login._id)) throw new SecretaryError(422, 'IS_MANAGER', 'A branch manager cannot also be the secretary.')
  if (login.role !== 'Therapist') throw new SecretaryError(422, 'INVALID_SECRETARY', 'Only a therapist account can be the secretary.')

  const same = String(branch.secretary?.employee_id || '') === String(emp._id)
  if (same && nextMode === modeOf(branch)) return { changed: false, secretary: await secretaryView(db, branch) }
  const secretary = same ? branch.secretary : { employee_id: emp._id, user_id: login._id, assigned_by: user._id, assigned_at: now }
  try {
    await db.collection('branchs').updateOne({ _id: branch._id }, { $set: { secretary, payment_verification: nextMode, updated_at: now } })
  } catch (err) {
    // The partial unique index on secretary.user_id: one person is secretary of one branch only.
    if (err.code === 11000) throw new SecretaryError(409, 'SECRETARY_ELSEWHERE', `${fullName(emp)} is already the secretary of another branch.`)
    throw err
  }
  if (!same) {
    await auditBranch(ctx, old ? 'branch_secretary_changed' : 'branch_secretary_assigned', branch,
      old ? `Changed the secretary of "${branch.branch_name}" from ${fullName(old)} to ${fullName(emp)}.` : `Assigned ${fullName(emp)} as secretary of "${branch.branch_name}".`,
      { employee_id: String(emp._id), ...(old ? { previous_employee_id: String(old._id) } : {}), payment_verification: nextMode })
    await tell(db, login.email, `You are now the secretary of ${branch.branch_name}`, `The Owner made you the secretary of ${branch.branch_name}. You can now confirm or reject GCash, Maya and GoTyme payments for this branch. Nothing changes in your therapist work.`)
    if (old && oldUser) await tell(db, oldUser.email, `You are no longer secretary of ${branch.branch_name}`, `You can no longer verify payments for ${branch.branch_name}.`, '/therapist/dashboard')
  } else {
    await auditBranch(ctx, 'branch_payment_verification_changed', branch, `Payment checks at "${branch.branch_name}" are now ${nextMode === 'secretary_only' ? 'secretary only' : 'secretary and Owner'}.`, { payment_verification: nextMode })
  }
  return { changed: true, secretary: await secretaryView(db, { ...branch, secretary }) }
}

/* ───────── who may check a payment (the ONE rule; enforced on every list, view, confirm and reject) ─────────
   secretary of the payment's branch                          -> yes
   Owner / Manager / Super Admin                              -> only when the branch has no secretary, or mode is 'secretary_and_owner'
   anyone else                                                -> no
   A secretary can never check a payment for their own child (it goes to the Owner). */
export function mayVerify(branch, user) {
  if (!branch || !user) return { ok: false, code: 'FORBIDDEN_BRANCH', message: 'This booking belongs to another branch.' }
  if (branch.secretary?.user_id && String(branch.secretary.user_id) === String(user._id)) return { ok: true, as: 'secretary' }
  if (['Owner', 'Manager', 'Super Admin'].includes(user.role)) {
    // A Manager only ever acts for their own branch.
    if (user.role === 'Manager' && String(branch.manager_user_id || '') !== String(user._id)) return { ok: false, code: 'FORBIDDEN_BRANCH', message: 'This booking belongs to another branch.' }
    if (!branch.secretary?.user_id || modeOf(branch) === 'secretary_and_owner') return { ok: true, as: 'owner' }
    return { ok: false, code: 'SECRETARY_ONLY', message: 'This branch has a secretary who checks payments. You can view them but not confirm or reject.' }
  }
  return { ok: false, code: 'NOT_ALLOWED', message: 'You cannot check payments.' }
}

// The people of a branch the other therapists can ask about a payment ("Your branch" card).
export async function branchTeam(db, branch) {
  const [manager, secretary] = await Promise.all([
    branch.manager_user_id ? db.collection('users').findOne({ _id: branch.manager_user_id }, { projection: { full_name: 1, email: 1 } }) : null,
    secretaryView(db, branch),
  ])
  return {
    branchName: branch.branch_name,
    manager: manager ? { name: manager.full_name || manager.email, email: manager.email, role: 'Manager' } : null,
    secretary: secretary ? { name: secretary.name, role: 'Secretary', email: (await db.collection('users').findOne({ _id: new ObjectId(secretary.userId) }, { projection: { email: 1 } }))?.email || null } : null,
  }
}
