// GET /api/maintenance/status   PUBLIC: { active, title, start, end, message }. Nothing about who is exempt.
// GET /api/maintenance/me       signed in: is the system down, and does THIS caller get through (Super Admin, test account,
//                               grace)? Only reachable past the gate, so a normal user gets the gate's 503 instead.
// GET /api/health               PUBLIC health check (stays open during maintenance).
import { getMongo, getDb } from '../mongo.js'
import { requireSession } from '../session.js'
import { maintenanceFor, publicMaintenanceStatus } from '../downtime.js'

const only = (method, res, req) => {
  if (req.method === method || (method === 'GET' && req.method === 'HEAD')) return true
  res.setHeader('Allow', method)
  res.status(405).json({ error: 'Method not allowed' })
  return false
}

export async function maintenanceStatus(req, res) {
  if (!only('GET', res, req)) return
  try {
    await getMongo()
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json(await publicMaintenanceStatus(await getDb()))
  } catch (err) {
    console.error('maintenance status error:', err.message)
    return res.status(500).json({ error: 'Could not read the maintenance status.' })
  }
}

export async function maintenanceMe(req, res) {
  if (!only('GET', res, req)) return
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { idle: false, touch: false })
    if (!ctx) return
    res.setHeader('Cache-Control', 'no-store')
    const m = await maintenanceFor(ctx.db, ctx.user, ctx.session)
    return res.status(200).json({ active: m.access !== 'open', access: m.access, readOnly: m.readOnly === true, ends_at: m.dt?.endAt ? new Date(m.dt.endAt).toISOString() : null })
  } catch (err) {
    console.error('maintenance me error:', err.message)
    return res.status(500).json({ error: 'Could not read the maintenance status.' })
  }
}

export function healthCheck(req, res) {
  if (!only('GET', res, req)) return
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).json({ ok: true, time: new Date().toISOString() })
}
