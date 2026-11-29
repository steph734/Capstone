// GET /api/patient/home                          the signed-in patient's Home page (cached 30 s)
// POST /api/patient/onboarding/complete          award the Getting started XP once (checked on the server)
// GET /api/patient/appointments/:id/ics          calendar file for their own confirmed appointment
import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { ownRecordIds } from '../profileClinical.js'
import { forged } from './profile.js'
import { buildPatientHome, appointmentIcs } from '../patientHome.js'
import { completeOnboarding } from '../patientOnboarding.js'
import { accountRecords } from '../patientRecord.js'

const CACHE_MS = 30000
const cache = new Map()
export const clearHomeCache = (userId) => cache.delete(String(userId))

// Changes the moment the patient books, finishes a game or saves their profile, so a cached page is dropped right away.
// It is read from the database, so it also works when another server instance handled the change.
async function stampOf(db, user) {
  const ids = (await accountRecords(db, user)).map((r) => r._id)
  const mine = { $or: [{ patient_id: { $in: ids } }, { booked_by: user._id }] }
  const [last, booked, games] = await Promise.all([
    db.collection('appointments').find(mine, { projection: { updated_at: 1 } }).sort({ updated_at: -1 }).limit(1).toArray(),
    db.collection('appointments').countDocuments(mine),
    db.collection('game_sessions').countDocuments({ patient_id: { $in: ids }, status: 'completed' }),
  ])
  return [user.email, +new Date(user.updated_at || 0), ids.length, booked, +new Date(last[0]?.updated_at || 0), games].join('|')
}

function route(fn, method = 'GET') {
  return async (req, res) => {
    if (req.method !== method) { res.setHeader('Allow', method); return res.status(405).json({ error: 'Method not allowed' }) }
    try {
      await getMongo()
      const ctx = await requireSession(req, res, { roles: ['Patient'], auditDenied: true, touch: method !== 'GET' })
      if (!ctx) return
      const ids = await ownRecordIds(ctx.db, ctx.user)
      // `id` in the path of the calendar route names an appointment, not a person.
      const probe = { query: req.query, body: req.body }
      if (forged(probe, ctx.user, ids)) return res.status(403).json({ error: 'You can only see your own page.', code: 'FORBIDDEN' })
      return await fn(ctx, req, res)
    } catch (err) {
      if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code })
      console.error('patient home:', err.message)
      return res.status(500).json({ error: 'We could not load your page. Please try again.' })
    }
  }
}

export const home = route(async (ctx, req, res) => {
  const key = String(ctx.user._id)
  const hit = cache.get(key)
  res.setHeader('Cache-Control', 'private, no-store')
  const stamp = await stampOf(ctx.db, ctx.user)
  if (!req.query.fresh && hit && Date.now() - hit.at < CACHE_MS && hit.stamp === stamp) return res.json(hit.data)
  const data = await buildPatientHome(ctx.db, ctx.user, { ip: ctx.ip })
  if (cache.size > 500) cache.clear()
  cache.set(key, { at: Date.now(), stamp, data })
  return res.json(data)
})

export const onboardingComplete = route(async (ctx, req, res) => {
  const out = await completeOnboarding(ctx.db, ctx.user)
  clearHomeCache(ctx.user._id)
  return res.json({ ok: true, ...out })
}, 'POST')

export const ics = route(async (ctx, req, res) => {
  const id = String(req.params.id || '')
  if (!/^[a-f0-9]{24}$/i.test(id)) return res.status(404).json({ error: 'Appointment not found.' })
  const file = await appointmentIcs(ctx.db, ctx.user, new ObjectId(id))
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="therapypro-session.ics"')
  res.setHeader('Cache-Control', 'private, no-store')
  return res.send(file)
})
