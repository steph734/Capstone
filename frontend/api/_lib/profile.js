// The Owner's and Manager's "My Profile". The user and branch always come from the session.
//
// Where things live:
//   users      full_name, email, phone, about, profile_photo_url, pending_email, pending_email_token_hash, pending_email_expires_at
//   branchs    (the Owner's MAIN branch) business_name, business_license, address, website (read only here)
//   user_profiles   older saved values, read only as a fallback until the profile is saved again
//   staff_documents (GridFS, the file storage already used for staff photos)   profile photos
import crypto from 'crypto'
import { ObjectId } from 'mongodb'
import { sendEmail } from './brevo.js'
import { generateInviteToken, hashInviteToken } from './staffInvite.js'
import { checkPasswordReentry } from './passwordCheck.js'
import { audit } from './noteAccess.js'
import { buildOwnerDashboard, manilaDay, dayStart } from './ownerDashboard.js'
import { inviteExpired } from './inviteSummary.js'
import { validateProfile, isEmail } from './profileRules.js'
import { therapistView, updateTherapist, patientView, updatePatient, notifyMinorGuardians, followEmailChange, mirrorPhoto } from './profileClinical.js'

export const EMAIL_LINK_MS = 24 * 60 * 60 * 1000
export class ProfileError extends Error {
  constructor(status, code, message, fields) { super(message); this.status = status; this.code = code; if (fields) this.fields = fields }
}
const lower = (v) => String(v || '').trim().toLowerCase()
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const userDoc = (db, id) => db.collection('users').findOne({ _id: id }, { projection: { password: 0, pending_email_token_hash: 0 } })

const mainBranch = (db, ownerId) => db.collection('branchs').findOne({ is_main: true, owner_user_id: ownerId })

async function stats(db, branchId, branches, now) {
  const dash = await buildOwnerDashboard(db, { branchId, now })
  const staff = branchId ? await db.collection('employees').find({ branch_id: branchId }, { projection: { _id: 1 } }).toArray() : null
  const month = manilaDay(now).slice(0, 7)
  const next = month.endsWith('-12') ? `${Number(month.slice(0, 4)) + 1}-01` : `${month.slice(0, 5)}${String(Number(month.slice(5)) + 1).padStart(2, '0')}`
  const sessions = await db.collection('appointments').countDocuments({
    is_archived: { $ne: true }, status: { $nin: ['Cancelled', 'No Show'] }, session_date: { $gte: dayStart(`${month}-01`), $lt: dayStart(`${next}-01`) },
    ...(staff ? { employee_id: { $in: staff.map((e) => e._id) } } : {}),
  })
  return { staff: dash.kpis.staff.value, patients: dash.kpis.patients.value, branches, sessionsThisMonth: sessions }
}

export async function getProfile(db, sessionUser, now = new Date()) {
  const user = await userDoc(db, sessionUser._id)
  if (!user) throw new ProfileError(404, 'NOT_FOUND', 'Account not found.')
  const old = (await db.collection('user_profiles').findOne({ user_id: user._id }))?.profile || {}
  const isOwner = user.role === 'Owner'
  const photo = user.profile_photo_url || (typeof old.avatar === 'string' && old.avatar.startsWith('data:image/') ? old.avatar : null)
  const out = {
    role: user.role,
    name: user.full_name,
    email: user.email,
    phone: user.phone ?? old.phone ?? '',
    status: user.status,
    isVerified: user.is_verified === true,
    createdAt: user.created_at || null,
    lastLogin: user.last_login || null,
    passwordChangedAt: user.password_change_at || null,
    photoUrl: photo,
    pendingEmail: user.pending_email && !inviteExpired({ expires_at: user.pending_email_expires_at }, now) ? user.pending_email : null,
  }
  if (user.role === 'Therapist') return therapistView(db, user, out, old, now)
  if (user.role === 'Patient') return patientView(db, user, out, old, now)
  if (isOwner) {
    const main = await mainBranch(db, user._id)
    const branches = (await db.collection('branchs').find({}, { projection: { 'manager_invite.token_hash': 0 } }).toArray()).filter((b) => {
      // Their branches. Branches created before owners were recorded have neither owner field and are included too.
      const owners = [b.owner_user_id, b.owner_id].filter(Boolean).map(String)
      return b.status !== 'Archived' && (!owners.length || owners.includes(String(user._id)))
    })
    const ids = branches.map((b) => b.manager_user_id).filter(Boolean)
    const managers = new Map((await db.collection('users').find({ _id: { $in: ids } }, { projection: { full_name: 1 } }).toArray()).map((u) => [String(u._id), u.full_name]))
    out.about = user.about ?? old.bio ?? ''
    out.mainBranch = main ? main.branch_name : null
    out.business = {
      name: main?.business_name ?? old.businessName ?? '', license: main?.business_license ?? old.businessLicense ?? '',
      address: main?.address ?? old.address ?? '', website: main?.website || '', editable: Boolean(main),
      // Shown to patients on Home (Your clinic), in appointment details and in confirmation emails.
      addressLine1: main?.address_line1 || '', addressLine2: main?.address_line2 || '', lat: main?.lat ?? null, lng: main?.lng ?? null,
    }
    out.branches = branches.map((b) => {
      const isMain = b.is_main === true
      const manager = managers.get(String(b.manager_user_id)) || null
      const invited = !isMain && !manager && b.manager_invite && !inviteExpired(b.manager_invite, now)
      return { id: String(b._id), name: b.branch_name, status: b.status, isMain, owner: isMain ? user.full_name : null, manager, invite: invited ? b.manager_invite.email : null }
    }).sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name))
    out.stats = await stats(db, null, out.branches.length, now)
  } else {
    if (!user.branch_id) {
      out.branch = null
      out.stats = { staff: 0, patients: 0, branches: 0, sessionsThisMonth: 0 }
    } else {
      const b = await db.collection('branchs').findOne({ _id: user.branch_id }, { projection: { branch_name: 1, address: 1, contact_number: 1, status: 1 } })
      out.branch = b ? { name: b.branch_name, address: b.address || '', phone: b.contact_number || '', status: b.status } : null
      out.stats = await stats(db, user.branch_id, b ? 1 : 0, now)
    }
    const main = await db.collection('branchs').findOne({ is_main: true }, { projection: { branch_name: 1, owner_user_id: 1 } })
    const owner = main?.owner_user_id ? await db.collection('users').findOne({ _id: main.owner_user_id }, { projection: { full_name: 1, email: 1 } }) : null
    out.reportsTo = owner ? { name: owner.full_name, email: owner.email, branch: main.branch_name } : null
  }
  return out
}

// field -> its name in the older `user_profiles` copy
const OLD_KEYS = { phone: 'phone', about: 'bio', business_name: 'businessName', business_license: 'businessLicense' }

export async function updateProfile(ctx, body, now = new Date()) {
  const { db, user } = ctx
  const { value, fields } = validateProfile(body, user.role)
  if (Object.keys(fields).length) throw new ProfileError(422, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', fields)
  if (user.role === 'Therapist' || user.role === 'Patient') {
    await (user.role === 'Therapist' ? updateTherapist : updatePatient)(db, user, value, now)
    await audit(db, { user, action: 'profile_updated', ip: ctx.ip, meta: { fields: Object.keys(value) } }).catch(() => {})
    return getProfile(db, user, now)
  }
  const set = { updated_at: now }
  const unset = {}
  if (value.full_name) set.full_name = value.full_name
  for (const key of ['phone', 'about']) {
    if (!(key in value)) continue
    if (value[key]) set[key] = value[key]
    else unset[key] = ''
  }
  const business = ['business_name', 'business_license', 'address', 'address_line1', 'address_line2', 'lat', 'lng'].filter((k) => k in value)
  // The two address lines keep the required single `address` in step (unless the Owner sent that too).
  if (('address_line1' in value || 'address_line2' in value) && !('address' in value)) {
    const joined = [value.address_line1, value.address_line2].filter(Boolean).join(', ')
    if (joined) { value.address = joined; business.push('address') }
  }
  let main = null
  if (business.length) {
    if (value.address === '') throw new ProfileError(422, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', { address: 'Enter the address.' })
    main = await mainBranch(db, user._id)
    if (!main) throw new ProfileError(409, 'NO_MAIN_BRANCH', 'Your account is not linked to a main branch yet, so business details cannot be saved.')
  }
  // The branch first: if it is refused, nothing else has changed.
  if (main) {
    const bSet = { updated_at: now }
    const bUnset = {}
    for (const key of business) {
      if (value[key] !== '' && value[key] != null) bSet[key] = value[key]
      else bUnset[key] = ''
    }
    await db.collection('branchs').updateOne({ _id: main._id }, { $set: bSet, ...(Object.keys(bUnset).length ? { $unset: bUnset } : {}) })
  }
  await db.collection('users').updateOne({ _id: user._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) })
  // A cleared field must not come back from the older saved copy.
  const cleared = Object.keys(value).filter((k) => !value[k] && OLD_KEYS[k])
  if (cleared.length) await db.collection('user_profiles').updateOne({ user_id: user._id }, { $unset: Object.fromEntries(cleared.map((k) => [`profile.${OLD_KEYS[k]}`, ''])) })
  await audit(db, { user, action: 'profile_updated', ip: ctx.ip, meta: { fields: Object.keys(value) } }).catch(() => {})
  return getProfile(db, user, now)
}

/* ───────── email change: the old address keeps working until the new one is confirmed ───────── */
const taken = (db, email, exceptId) => {
  const same = { $regex: `^${escapeRe(email)}$`, $options: 'i' }
  return db.collection('users').findOne({ _id: { $ne: exceptId }, $or: [{ email: same }, { username: same }] }, { projection: { _id: 1 } })
}

export async function requestEmailChange(ctx, { email: raw, passwordHash } = {}, now = new Date()) {
  const { db, user } = ctx
  const email = lower(raw)
  if (!isEmail(email)) throw new ProfileError(422, 'VALIDATION_ERROR', 'Enter a valid email address.', { email: 'Enter a valid email address.' })
  if (email === lower(user.email)) throw new ProfileError(422, 'VALIDATION_ERROR', 'That is already your email.', { email: 'That is already your email.' })
  if (await taken(db, email, user._id)) throw new ProfileError(409, 'EMAIL_IN_USE', 'Another account already uses this email.', { email: 'Another account already uses this email.' })
  const check = await checkPasswordReentry(db, user, passwordHash)
  if (!check.ok) throw new ProfileError(422, 'WRONG_PASSWORD', check.error, { password: check.error })
  const token = generateInviteToken()
  await db.collection('users').updateOne({ _id: user._id }, { $set: { pending_email: email, pending_email_token_hash: hashInviteToken(token), pending_email_expires_at: new Date(now.getTime() + EMAIL_LINK_MS), updated_at: now } })
  const link = `${(process.env.PUBLIC_APP_URL || ctx.origin || 'https://therapypro.app').replace(/\/$/, '')}/confirm-email?token=${token}`
  try {
    await sendEmail({ to: email, subject: 'Confirm your new TherapyPro email', html: `<p>Confirm this address for your TherapyPro account:</p><p><a href="${esc(link)}">Confirm my new email</a></p><p>The link works for 24 hours. Until then you keep signing in with your current email.</p>`, plain: `Confirm your new TherapyPro email: ${link}\nThe link works for 24 hours.` })
  } catch (err) {
    console.error('email change mail failed:', err.message)
    throw new ProfileError(502, 'EMAIL_FAILED', 'We could not send the confirmation email. Please try again.')
  }
  // A heads-up to the current address, so an unwanted change is noticed.
  sendEmail({ to: user.email, subject: 'An email change was requested', html: `<p>A change of your TherapyPro sign-in email to ${esc(email)} was requested. If this was not you, change your password now.</p>`, plain: `A change of your TherapyPro sign-in email to ${email} was requested. If this was not you, change your password now.` }).catch(() => {})
  if (user.role === 'Patient') await notifyMinorGuardians(db, user, `A change of the sign-in email to ${email} was requested.`, now).catch((e) => console.error('guardian notice failed:', e.message))
  await audit(db, { user, action: 'account_email_change_requested', ip: ctx.ip, meta: { to: email } }).catch(() => {})
  return { pendingEmail: email }
}

const badLink = () => new ProfileError(410, 'LINK_INVALID', 'This confirmation link has expired or was already used. Ask for a new one from your profile.')

export async function confirmEmailChange(db, token, { ip = null, now = new Date() } = {}) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw badLink()
  const hash = hashInviteToken(token)
  const user = await db.collection('users').findOne({ pending_email_token_hash: hash })
  if (!user || !user.pending_email || new Date(user.pending_email_expires_at) <= now || user.is_archived) throw badLink()
  const email = user.pending_email
  const old = lower(user.email)
  if (await taken(db, email, user._id)) throw new ProfileError(409, 'EMAIL_IN_USE', 'Another account now uses this email. Ask for a different one from your profile.')
  let claim
  try {
    claim = await db.collection('users').updateOne({ _id: user._id, pending_email_token_hash: hash }, {
      $set: { email, is_verified: true, updated_at: now, ...(lower(user.username) === old ? { username: email } : {}) },
      $unset: { pending_email: '', pending_email_token_hash: '', pending_email_expires_at: '' },
    })
  } catch (err) {
    if (err.code === 11000) throw new ProfileError(409, 'EMAIL_IN_USE', 'Another account now uses this email.')
    throw err
  }
  if (!claim.modifiedCount) throw badLink()
  // Everything that finds this person by email follows the new address.
  await db.collection('sessions').updateMany({ user_id: user._id }, { $set: { email } })
  await db.collection('notifications').updateMany({ recipient_email: old }, { $set: { recipient_email: email } })
  await db.collection('employees').updateOne({ email: old }, { $set: { email, updated_at: now } }).catch((err) => console.error('staff record email not updated:', err.message))
  await followEmailChange(db, user, old, email, now).catch((err) => console.error('linked records not updated:', err.message))
  await audit(db, { user: { ...user, email }, action: 'account_email_changed', ip, meta: { from: old, to: email } }).catch(() => {})
  return { email }
}

/* ───────── photo (GridFS, the storage already used for staff files) ───────── */
export const PHOTO_PREFIX = '/api/profile-photos/'
async function removeStored(bucket, userId) {
  for (const f of await bucket.find({ 'metadata.kind': 'user_photo', 'metadata.user_id': userId }).toArray()) await bucket.delete(f._id).catch(() => {})
}
export async function savePhoto(ctx, bucket, { buffer, contentType }, now = new Date()) {
  const { db, user } = ctx
  const publicId = crypto.randomBytes(16).toString('hex')
  await removeStored(bucket, user._id)
  await new Promise((resolve, reject) => {
    const stream = bucket.openUploadStream(`profile-${publicId}`, { metadata: { kind: 'user_photo', user_id: user._id, public_id: publicId, contentType } })
    stream.on('error', reject).on('finish', resolve)
    stream.end(buffer)
  })
  const url = `${PHOTO_PREFIX}${publicId}`
  await db.collection('users').updateOne({ _id: user._id }, { $set: { profile_photo_url: url, updated_at: now } })
  await mirrorPhoto(db, user, url, now).catch((e) => console.error('photo not copied to the clinic record:', e.message))
  return { photoUrl: url }
}
export async function deletePhoto(ctx, bucket, now = new Date()) {
  const { db, user } = ctx
  await removeStored(bucket, user._id)
  await db.collection('users').updateOne({ _id: user._id }, { $unset: { profile_photo_url: '' }, $set: { updated_at: now } })
  await db.collection('user_profiles').updateOne({ user_id: new ObjectId(String(user._id)) }, { $unset: { 'profile.avatar': '' } })
  await mirrorPhoto(db, user, null, now).catch((e) => console.error('photo not removed from the clinic record:', e.message))
  return { photoUrl: null }
}
