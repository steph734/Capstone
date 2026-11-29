// GET /api/patient/home                          the signed-in patient's Home page (cached 30 s)
// GET /api/patient/appointments/:id/ics          calendar file for their own confirmed appointment
import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { ownRecordIds } from '../profileClinical.js'
import { forged } from './profile.js'
import { buildPatientHome, appointmentIcs } from '../patientHome.js'

const CACHE_MS = 30000
const cache = new Map()
export const clearHomeCache = (userId) => cache.delete(String(userId))

function route(fn) {
  return async (req, res) => {
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
    try {
      await getMongo()
      const ctx = await requireSession(req, res, { roles: ['Patient'], auditDenied: true, touch: false })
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
  if (!req.query.fresh && hit && Date.now() - hit.at < CACHE_MS && hit.email === ctx.user.email) return res.json(hit.data)
  const data = await buildPatientHome(ctx.db, ctx.user, { ip: ctx.ip })
  if (cache.size > 500) cache.clear()
  cache.set(key, { at: Date.now(), email: ctx.user.email, data })
  return res.json(data)
})

export const ics = route(async (ctx, req, res) => {
  const id = String(req.params.id || '')
  if (!/^[a-f0-9]{24}$/i.test(id)) return res.status(404).json({ error: 'Appointment not found.' })
  const file = await appointmentIcs(ctx.db, ctx.user, new ObjectId(id))
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="therapypro-session.ics"')
  res.setHeader('Cache-Control', 'private, no-store')
  return res.send(file)
})
