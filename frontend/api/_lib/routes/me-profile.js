// The signed-in person's own profile details (display name, photo and the other fields their profile page edits).
//   GET /api/me/profile   -> { profile }  ({} when nothing has been saved yet)
//   PUT /api/me/profile   -> { profile }  replaces the saved profile; also updates the account's display name
// Details are kept in `user_profiles` (one document per user). An OWNER who changes the email also changes the sign-in email
// in `users`: that needs the current password (SHA-256 hex, as at login) and an address no other account uses.
// Who the caller is comes from the server session, never from the request.
import { getMongo } from '../mongo.js'
import { requireSession, getClientIp } from '../session.js'
import { audit } from '../noteAccess.js'
import { checkPasswordReentry } from '../passwordCheck.js'
import { tooManyRequests } from '../rateLimit.js'

const TEXT_LIMITS = {
  name: 80, title: 120, phone: 40, dateOfBirth: 40, school: 120, guardian: 80,
  diagnosis: 120, therapist: 80, joined: 40, bio: 1000, email: 120,
  address: 200, businessName: 120, businessLicense: 60,
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const lower = (v) => String(v || '').trim().toLowerCase()
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Moves the account to a new sign-in email. -> { fields } when refused, otherwise {}.
async function changeEmail(ctx, req, email) {
  const { db, user } = ctx
  const old = lower(user.email)
  if (!EMAIL_RE.test(email)) return { fields: { email: 'Enter a valid email address.' } }
  const same = { $regex: `^${escapeRe(email)}$`, $options: 'i' }
  if (await db.collection('users').findOne({ _id: { $ne: user._id }, $or: [{ email: same }, { username: same }] }, { projection: { _id: 1 } })) {
    return { fields: { email: 'Another account already uses this email.' } }
  }
  const check = await checkPasswordReentry(db, user, req.body?.passwordHash)
  if (!check.ok) return { fields: { password: check.error } }
  const set = { email, updated_at: new Date(), ...(lower(user.username) === old ? { username: email } : {}) }
  await db.collection('users').updateOne({ _id: user._id }, { $set: set })
  // Everything that finds this person by email follows the new address.
  await db.collection('sessions').updateMany({ user_id: user._id }, { $set: { email } })
  await db.collection('notifications').updateMany({ recipient_email: old }, { $set: { recipient_email: email } })
  await db.collection('employees').updateOne({ email: old }, { $set: { email, updated_at: new Date() } })
    .catch((err) => console.error('me/profile: staff record email not updated:', err.message))
  await audit(db, { user, action: 'account_email_changed', ip: getClientIp(req), meta: { from: old, to: email } }).catch(() => {})
  user.email = email
  return {}
}

const MAX_AVATAR_DATA_URL = 120000 // ~90 KB of image; the page resizes photos to about 256px first
const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/

function cleanProfile(body) {
  const src = body && typeof body === 'object' ? body : {}
  const out = {}
  const fields = {}
  for (const [key, max] of Object.entries(TEXT_LIMITS)) {
    const v = typeof src[key] === 'string' ? src[key].trim() : ''
    if (v.length > max) fields[key] = `Keep this under ${max} characters.`
    else if (v) out[key] = v // empty values are left out, never stored
  }
  if (!out.name && !fields.name) fields.name = 'Please enter your name.'
  if (typeof src.avatar === 'string' && src.avatar) {
    const a = src.avatar.trim()
    const ok = (/^https:\/\/\S{1,480}$/.test(a) || /^\/[\w./-]{1,200}$/.test(a))
      || (a.length <= MAX_AVATAR_DATA_URL && IMAGE_DATA_URL.test(a))
    if (!ok) fields.avatar = 'That photo could not be used. Choose a smaller JPG, PNG or WebP image.'
    else out.avatar = a
  }
  return { out, fields }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { idle: false })
    if (!ctx) return
    res.setHeader('Cache-Control', 'no-store')
    const col = ctx.db.collection('user_profiles')
    const userId = ctx.user._id
    const isOwner = ctx.user.role === 'Owner'

    if (req.method === 'GET') {
      const doc = await col.findOne({ user_id: userId })
      const profile = doc?.profile || {}
      // For the Owner the account is the truth for name and email.
      return res.status(200).json({ profile: isOwner ? { ...profile, email: ctx.user.email, name: ctx.user.full_name || profile.name } : profile })
    }

    const { out, fields } = cleanProfile(req.body)
    if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields.', fields })
    const now = new Date()
    const email = lower(out.email)
    if (isOwner && email && email !== lower(ctx.user.email)) {
      if (await tooManyRequests(res, `email-change:${userId}`, { max: 10, windowMs: 15 * 60 * 1000, userId })) return
      const refused = await changeEmail(ctx, req, email)
      if (refused.fields) return res.status(422).json({ error: Object.values(refused.fields)[0], fields: refused.fields })
    }
    if (isOwner) out.email = ctx.user.email
    await col.updateOne({ user_id: userId }, { $set: { profile: out, updated_at: now }, $setOnInsert: { created_at: now } }, { upsert: true })
    // The display name on the account follows the profile, so every page and every login shows the same name.
    await ctx.db.collection('users').updateOne({ _id: userId }, { $set: { full_name: out.name, updated_at: now } })
    return res.status(200).json({ profile: out })
  } catch (err) {
    console.error('me/profile error:', err.message)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not save your profile.' })
  }
}
