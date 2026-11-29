// GET|PATCH /api/profile                 Owner / Manager / Therapist / Patient: read or change your own profile
// POST|DELETE /api/profile/photo         multipart "photo" (JPG / PNG, up to 2 MB, 512 px)
// POST /api/profile/email-change         { email, passwordHash }  sends a confirmation link; nothing changes yet
// GET  /api/profile/email-confirm?token= public: the emailed token is the proof
// GET  /api/profile-photos/:id           public image (unguessable id; <img> cannot send a sign-in token)
import mongoose from 'mongoose'
import multer from 'multer'
import { getMongo, getDb } from '../mongo.js'
import { requireSession, getClientIp } from '../session.js'
import { tooManyRequests } from '../rateLimit.js'
import { prepareReceipt } from '../receiptFile.js'
import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE, imageSize } from '../profileRules.js'
import * as P from '../profile.js'
import { ownRecordIds } from '../profileClinical.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 2 } }).single('photo')
const runUpload = (req, res) => new Promise((resolve, reject) => upload(req, res, (err) => (err
  ? reject(new P.ProfileError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_PHOTO', err.code === 'LIMIT_FILE_SIZE' ? 'Choose a photo up to 2 MB.' : 'We could not read your upload.'))
  : resolve())))
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'staff_documents' })

function fail(res, err, label) {
  if (err.status && (err.status < 500 || err.code === 'EMAIL_FAILED')) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.fields ? { fields: err.fields } : {}) })
  console.error(`${label}:`, err.message)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

// The caller is the session user, full stop. Naming anybody (or any branch) else is refused.
export function forged(req, user, ids = {}) {
  const me = String(user._id)
  const branch = String(ids.branch || user.branch_id || '')
  const own = { user_id: me, userId: me, _id: me, id: me, branch_id: branch, branchId: branch, employee_id: ids.employee || '', employeeId: ids.employee || '', patient_id: ids.patient || '', patientId: ids.patient || '' }
  return [req.query, req.body].some((src) => src && typeof src === 'object' && Object.keys(own).some((k) => k in src && String(src[k]) !== own[k]))
}

function route(methods, fn) {
  return async (req, res) => {
    if (!methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); return res.status(405).json({ error: 'Method not allowed' }) }
    try {
      await getMongo()
      const session = await requireSession(req, res, { roles: ['Owner', 'Manager', 'Therapist', 'Patient'], auditDenied: true, touch: req.method !== 'GET' })
      if (!session) return
      session.ids = await ownRecordIds(session.db, session.user)
      if (forged(req, session.user, session.ids)) return res.status(403).json({ error: 'You can only use your own profile.', code: 'FORBIDDEN' })
      res.setHeader('Cache-Control', 'private, no-store')
      return await fn({ ...session, origin: req.headers.origin }, req, res)
    } catch (err) { return fail(res, err, 'profile') }
  }
}

export const myProfile = route(['GET', 'PATCH'], async (ctx, req, res) => res.json({ profile: req.method === 'GET' ? await P.getProfile(ctx.db, ctx.user) : await P.updateProfile(ctx, req.body) }))

export const photo = route(['POST', 'DELETE'], async (ctx, req, res) => {
  if (await tooManyRequests(res, `profile-photo:${ctx.user._id}`, { max: 20, windowMs: 15 * 60 * 1000 })) return
  if (req.method === 'DELETE') return res.json(await P.deletePhoto(ctx, bucket()))
  await runUpload(req, res)
  if (forged(req, ctx.user, ctx.ids)) return res.status(403).json({ error: 'You can only use your own profile.', code: 'FORBIDDEN' })
  let image
  try { image = prepareReceipt(req.file?.buffer) } catch (err) { // real image bytes only; camera data removed
    throw new P.ProfileError(err.status || 400, 'INVALID_PHOTO', err.code === 'FILE_TOO_LARGE' ? 'Choose a photo up to 2 MB.' : 'Choose a JPG or PNG photo.')
  }
  const size = imageSize(image.buffer)
  if (!size || size.width > PHOTO_MAX_SIDE || size.height > PHOTO_MAX_SIDE) throw new P.ProfileError(400, 'INVALID_PHOTO', `The photo must be at most ${PHOTO_MAX_SIDE} by ${PHOTO_MAX_SIDE} pixels.`)
  return res.status(201).json(await P.savePhoto(ctx, bucket(), image))
})

export const emailChange = route(['POST'], async (ctx, req, res) => {
  if (await tooManyRequests(res, `email-change:${ctx.user._id}`, { max: 6, windowMs: 15 * 60 * 1000 })) return
  return res.json(await P.requestEmailChange(ctx, req.body || {}))
})

export async function emailConfirm(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    if (await tooManyRequests(res, `email-confirm:${getClientIp(req)}`, { max: 30, windowMs: 15 * 60 * 1000 })) return
    res.setHeader('Cache-Control', 'no-store')
    return res.json({ ok: true, ...(await P.confirmEmailChange(await getDb(), String(req.query?.token || ''), { ip: getClientIp(req) })) })
  } catch (err) { return fail(res, err, 'email confirm') }
}

export async function photoFile(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const id = String(req.params.id || '')
    const files = /^[a-f0-9]{32}$/.test(id) ? await bucket().find({ 'metadata.kind': 'user_photo', 'metadata.public_id': id }).toArray() : []
    if (!files.length) return res.status(404).json({ error: 'Photo not found.' })
    res.setHeader('Content-Type', files[0].metadata.contentType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable')
    return bucket().openDownloadStream(files[0]._id).on('error', () => res.end()).pipe(res)
  } catch (err) { return fail(res, err, 'profile photo') }
}
