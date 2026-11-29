// Branch Managers: who runs each non-main branch. Managers are login accounts in `users` (role 'Manager', branch_id);
// the branch holds manager_user_id, or a pending manager_invite (only the SHA-256 of the token is stored).
// One Manager (or one pending invite) per branch, one branch per Manager. The main branch has an Owner instead.
import bcrypt from 'bcryptjs'
import { ObjectId } from 'mongodb'
import { sendEmail } from './brevo.js'
import { INVITE_TTL_MS, generateInviteToken, hashInviteToken } from './staffInvite.js'
import { inviteExpired } from './inviteSummary.js'
import { auditBranch } from './adminBranches.js'
import { User } from './models/user.js'

export class ManagerError extends Error {
  constructor(status, code, message, fields) { super(message); this.status = status; this.code = code; if (fields) this.fields = fields }
}

const lower = (v) => String(v || '').trim().toLowerCase()
const isId = (s) => /^[a-f0-9]{24}$/i.test(String(s || ''))
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''))
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const when = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const appBase = (origin) => (process.env.PUBLIC_APP_URL || origin || 'https://therapypro.app').trim().replace(/\/$/, '')


export async function findBranch(db, id) {
  const branch = isId(id) ? await db.collection('branchs').findOne({ _id: new ObjectId(String(id)) }) : null
  if (!branch) throw new ManagerError(404, 'NOT_FOUND', 'Branch not found.')
  return branch
}
function mustBeManageable(branch) {
  if (branch.is_main === true) throw new ManagerError(409, 'MAIN_BRANCH', 'The main branch has an Owner, not a Manager.')
  if (branch.status === 'Archived') throw new ManagerError(409, 'BRANCH_ARCHIVED', 'Restore this branch first.')
}

/* ───────── notices (best effort: a failed notice never undoes the change) ───────── */
async function tell(db, email, title, body) {
  if (!email) return
  try {
    await db.collection('notifications').insertOne({ recipient_email: lower(email), type: 'branch', title, body, link: '/owner/dashboard', read: false, created_at: new Date() })
  } catch (err) { console.error('manager notice (in-app) failed:', err.message) }
  try { await sendEmail({ to: email, subject: title, html: `<p>${esc(body)}</p>`, plain: body }) } catch (err) { console.error('manager notice email failed:', err.message) }
}

/* ───────── pick an existing Manager ───────── */
export async function candidates(db, branchId) {
  const [managers, branches] = await Promise.all([
    db.collection('users').find({ role: { $in: ['Manager', 'Owner'] }, is_archived: { $ne: true } }, { projection: { full_name: 1, email: 1, role: 1, branch_id: 1 } }).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1, is_main: 1 } }).toArray(),
  ])
  const nameOf = new Map(branches.map((b) => [String(b._id), b.branch_name]))
  const main = branches.find((b) => b.is_main === true)
  return managers.map((u) => {
    const owner = u.role === 'Owner'
    const at = u.branch_id ? String(u.branch_id) : null
    const state = owner ? 'owner' : !at ? 'available' : at === String(branchId || '') ? 'current' : 'busy'
    return { id: String(u._id), name: u.full_name, email: u.email, state, branchName: owner ? main?.branch_name || '' : at ? nameOf.get(at) || 'another branch' : '' }
  }).sort((a, b) => ['current', 'available', 'busy', 'owner'].indexOf(a.state) - ['current', 'available', 'busy', 'owner'].indexOf(b.state) || a.name.localeCompare(b.name))
}

// The user may be assigned to this branch (or to a new one when branch is null).
export async function checkAssignable(db, branch, userId) {
  if (branch) mustBeManageable(branch)
  const user = isId(userId) ? await db.collection('users').findOne({ _id: new ObjectId(String(userId)) }) : null
  if (!user || user.role !== 'Manager' || user.is_archived || lower(user.status) !== 'active') throw new ManagerError(422, 'INVALID_MANAGER', 'Choose an active Manager account.')
  if (user.branch_id && String(user.branch_id) !== String(branch?._id || '')) throw new ManagerError(409, 'MANAGER_ALREADY_ASSIGNED', `${user.full_name} already manages another branch.`)
  return user
}

export async function assignManager(ctx, branch, userId) {
  const { db } = ctx
  const user = await checkAssignable(db, branch, userId)
  if (String(branch.manager_user_id || '') === String(user._id)) return { already: true }
  const users = db.collection('users')
  const old = branch.manager_user_id ? await users.findOne({ _id: branch.manager_user_id }) : null
  const now = new Date()
  // Ordered writes with rollback: release the old Manager first (one Manager per branch is a unique index).
  if (old) await users.updateOne({ _id: old._id }, { $unset: { branch_id: '' }, $set: { updated_at: now } })
  try {
    await users.updateOne({ _id: user._id }, { $set: { branch_id: branch._id, updated_at: now } })
    await db.collection('branchs').updateOne({ _id: branch._id }, { $set: { manager_user_id: user._id }, $unset: { manager_invite: '' } })
  } catch (err) {
    await users.updateOne({ _id: user._id }, { $unset: { branch_id: '' } }).catch(() => {})
    if (old) await users.updateOne({ _id: old._id }, { $set: { branch_id: branch._id } }).catch(() => {})
    if (err.code === 11000) throw new ManagerError(409, 'MANAGER_ALREADY_ASSIGNED', 'That Manager is already assigned to a branch.')
    throw err
  }
  await auditBranch(ctx, old ? 'branch_manager_replaced' : 'branch_manager_assigned', branch,
    old ? `Replaced ${old.full_name} with ${user.full_name} as Manager of "${branch.branch_name}".` : `Assigned ${user.full_name} as Manager of "${branch.branch_name}".`,
    { manager_user_id: String(user._id), ...(old ? { previous_user_id: String(old._id) } : {}) })
  await tell(db, user.email, `You now manage ${branch.branch_name}`, `You were assigned as the Manager of ${branch.branch_name} on TherapyPro.`)
  if (old) await tell(db, old.email, `Your access to ${branch.branch_name} ended`, `You are no longer the Manager of ${branch.branch_name}.`)
  return { already: false }
}

export async function removeManager(ctx, branch) {
  const { db } = ctx
  mustBeManageable(branch)
  if (!branch.manager_user_id) throw new ManagerError(409, 'NO_MANAGER', 'This branch has no Manager.')
  const old = await db.collection('users').findOne({ _id: branch.manager_user_id })
  const toDraft = branch.status === 'Active'
  const now = new Date()
  await db.collection('branchs').updateOne({ _id: branch._id }, { $unset: { manager_user_id: '' }, ...(toDraft ? { $set: { status: 'Draft', updated_at: now } } : {}) })
  if (old) await db.collection('users').updateOne({ _id: old._id }, { $unset: { branch_id: '' }, $set: { updated_at: now } })
  await auditBranch(ctx, 'branch_manager_removed', branch, `Removed ${old?.full_name || 'the Manager'} from "${branch.branch_name}"${toDraft ? '; the branch moved to Draft' : ''}.`, { previous_user_id: old ? String(old._id) : null })
  if (old) await tell(db, old.email, `Your access to ${branch.branch_name} ended`, `You are no longer the Manager of ${branch.branch_name}.`)
  return { movedToDraft: toDraft, notice: toDraft ? `${branch.branch_name} moved to Draft because it has no Manager. Assign one to make it Active again.` : '' }
}

/* ───────── invite by email ───────── */
async function emailInUse(db, email) {
  return Boolean(await db.collection('users').findOne({ $or: [{ email }, { username: email }] }, { projection: { _id: 1 } }))
}
export async function checkInvite(db, branch, email) {
  if (!isEmail(email)) throw new ManagerError(422, 'INVALID_EMAIL', 'Enter a valid email address.', { email: 'Enter a valid email address.' })
  if (await emailInUse(db, email)) throw new ManagerError(409, 'EMAIL_IN_USE', 'Another account already uses this email.', { email: 'Another account already uses this email.' })
  if (!branch) return
  mustBeManageable(branch)
  if (branch.manager_user_id) throw new ManagerError(409, 'HAS_MANAGER', 'This branch already has a Manager. Remove them first.')
  if (branch.manager_invite && !inviteExpired(branch.manager_invite)) throw new ManagerError(409, 'INVITE_PENDING', 'This branch already has a pending invite. Resend or cancel it.')
}

async function mailInvite(ctx, branch, email, token) {
  const link = `${appBase(ctx.origin)}/accept-manager-invite?token=${token}`
  const by = ctx.user.full_name || ctx.user.email
  const text = `${by} invited you to manage ${branch.branch_name} on TherapyPro. Set your password here: ${link}\nThe link works for 7 days.`
  try {
    await sendEmail({ to: email, subject: `Invitation to manage ${branch.branch_name} on TherapyPro`, html: `<p>${esc(by)} invited you to manage <b>${esc(branch.branch_name)}</b> on TherapyPro.</p><p><a href="${esc(link)}">Set your password</a></p><p>The link works for 7 days.</p>`, plain: text })
    return true
  } catch (err) { console.error('manager invite email failed:', err.message); return false }
}

export async function inviteManager(ctx, branch, rawEmail, now = new Date()) {
  const email = lower(rawEmail)
  await checkInvite(ctx.db, branch, email)
  const token = generateInviteToken()
  const expires = new Date(now.getTime() + INVITE_TTL_MS)
  await ctx.db.collection('branchs').updateOne({ _id: branch._id }, { $set: { manager_invite: { email, token_hash: hashInviteToken(token), invited_by: ctx.user._id, invited_at: now, expires_at: expires } } })
  await auditBranch(ctx, 'branch_manager_invited', branch, `Invited ${email} to manage "${branch.branch_name}" (link expires ${when(expires)}).`, { email })
  return { emailSent: await mailInvite(ctx, branch, email, token), expiresAt: expires }
}

export async function resendInvite(ctx, branch, now = new Date()) {
  mustBeManageable(branch)
  const invite = branch.manager_invite
  if (!invite) throw new ManagerError(409, 'NO_INVITE', 'There is no invite to resend.')
  if (await emailInUse(ctx.db, invite.email)) throw new ManagerError(409, 'EMAIL_IN_USE', 'Another account now uses this email. Cancel the invite.')
  const token = generateInviteToken() // the old link stops working
  const expires = new Date(now.getTime() + INVITE_TTL_MS)
  await ctx.db.collection('branchs').updateOne({ _id: branch._id }, { $set: { 'manager_invite.token_hash': hashInviteToken(token), 'manager_invite.expires_at': expires, 'manager_invite.resent_at': now } })
  await auditBranch(ctx, 'branch_manager_invite_resent', branch, `Resent the manager invite for "${branch.branch_name}" to ${invite.email}.`, { email: invite.email })
  return { emailSent: await mailInvite(ctx, branch, invite.email, token), expiresAt: expires }
}

export async function cancelInvite(ctx, branch) {
  if (!branch.manager_invite) throw new ManagerError(409, 'NO_INVITE', 'There is no invite to cancel.')
  await ctx.db.collection('branchs').updateOne({ _id: branch._id }, { $unset: { manager_invite: '' } })
  await auditBranch(ctx, 'branch_manager_invite_cancelled', branch, `Cancelled the manager invite for "${branch.branch_name}".`, { email: branch.manager_invite.email })
  return {}
}

/* ───────── accept (public, the token is the proof) ───────── */
const gone = () => new ManagerError(410, 'INVITE_INVALID', 'This invite link is no longer valid. Ask for a new one.')
async function byToken(db, token, now) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw gone()
  const branch = await db.collection('branchs').findOne({ 'manager_invite.token_hash': hashInviteToken(token) })
  if (!branch || inviteExpired(branch.manager_invite, now) || branch.manager_user_id || branch.status === 'Archived') throw gone()
  return branch
}
export async function inviteInfo(db, token, now = new Date()) {
  const branch = await byToken(db, token, now)
  return { branchName: branch.branch_name, email: branch.manager_invite.email, expiresAt: branch.manager_invite.expires_at }
}

export async function acceptInvite(db, body, { ip = null, now = new Date() } = {}) {
  const branch = await byToken(db, body?.token, now)
  const full_name = String(body?.full_name || '').trim()
  const username = lower(body?.username)
  const password = String(body?.password || '') // already SHA-256 hashed by the browser, as at sign up
  const fields = {}
  if (full_name.length < 2 || full_name.length > 80) fields.full_name = 'Enter your full name.'
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fields.username = 'Use 3 to 40 letters, numbers, dots, dashes or underscores.'
  if (!/^[a-f0-9]{64}$/i.test(password)) fields.password = 'Choose a password.'
  if (Object.keys(fields).length) throw new ManagerError(422, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', fields)
  if (await db.collection('users').findOne({ $or: [{ username }, { email: username }] }, { projection: { _id: 1 } })) {
    throw new ManagerError(409, 'USERNAME_TAKEN', 'Choose another username.', { username: 'Choose another username.' })
  }
  const invite = branch.manager_invite
  if (await db.collection('users').findOne({ email: invite.email }, { projection: { _id: 1 } })) throw gone() // never says why
  // Claim the invite first: it works exactly once.
  const claim = await db.collection('branchs').updateOne({ _id: branch._id, 'manager_invite.token_hash': invite.token_hash }, { $unset: { manager_invite: '' } })
  if (!claim.modifiedCount) throw gone()
  let user
  try {
    user = await User.create({
      username, password: await bcrypt.hash(password, 10), full_name, role: 'Manager', branch_id: branch._id, email: invite.email,
      is_verified: true, status: 'Active', is_locked: false, is_archived: false, failed_login_attempts: 0,
    })
    await db.collection('branchs').updateOne({ _id: branch._id }, { $set: { manager_user_id: user._id } })
  } catch (err) {
    if (user) await db.collection('users').deleteOne({ _id: user._id }).catch(() => {})
    await db.collection('branchs').updateOne({ _id: branch._id }, { $set: { manager_invite: invite } }).catch(() => {})
    if (err.code === 11000) throw new ManagerError(409, 'USERNAME_TAKEN', 'Choose another username.', { username: 'Choose another username.' })
    throw err
  }
  await auditBranch({ db, user: { _id: user._id, role: 'Manager' }, ip }, 'branch_manager_invite_accepted', branch, `${full_name} accepted the invite and now manages "${branch.branch_name}".`, { manager_user_id: String(user._id) })
  const admins = await db.collection('users').find({ role: 'Super Admin', is_archived: { $ne: true } }, { projection: { email: 1 } }).toArray()
  for (const a of admins) await tell(db, a.email, 'Manager invite accepted', `${full_name} accepted the invite and now manages ${branch.branch_name}.`)
  return { email: invite.email }
}
