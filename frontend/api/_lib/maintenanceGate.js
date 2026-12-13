// THE maintenance gate. api/index.js installs it once, in front of every /api route (before apiGuard), so a direct API
// call with a valid token is refused just like a page load. While a scheduled downtime is in progress
// (see downtime.js: active, past startAt, not auto-expired) every request gets
//   503 { maintenance: true, message, ends_at }
// except:
//   - sign in, sign out and session refresh (OPEN below), the public status and the health check
//   - a Super Admin session
//   - a maintenance test account (users.maintenance_bypass: true). With "read-only during updates" on, only reads;
//     any write gets 423 { maintenance_readonly: true }. Every write they make is written to the Audit Logs.
//   - a session inside the 5-minute grace (an upload, payment or game that was in progress at the start)
// The downtime is read through getCurrent(), which caches it for 10 s. MAINTENANCE_BYPASS_SUPERADMIN=true lets a Super
// Admin through before the downtime is even read, so a broken record can never lock them out.
import { getDb } from './mongo.js'
import { peekSession, getClientIp } from './session.js'
import { getCurrent, isDown, accessFor, downtimeBody, getBypassMode } from './downtime.js'
import { audit } from './noteAccess.js'

const OPEN = [
  /^\/api\/auth\/(login|verify-login-otp|logout|heartbeat|reauth)$/, // sign in, sign out, session refresh / unlock
  /^\/api\/auth\/(google|facebook|social-signup|link)$/, // Google / Facebook sign in: like login, the route decides (blockingFor) who may enter
  /^\/api\/verify-credentials$/, // the login form's first step (rate limited); /api/auth/login then decides who may enter
  /^\/api\/staff-invite\/accept$/, // a new hire's one-time sign-in link; like login, the route itself decides (blockingFor) before using the link
  /^\/api\/staff-invite\/request-new$/, // "this link expired, ask the owner": only notifies the owner (rate limited)
  /^\/api\/staff-files\/[^/]+$/, // a 10-minute signed file link, minted only for an Owner / Super Admin who already passed this gate
  /^\/api\/maintenance\/status$/,
  /^\/api\/health$/,
  /^\/api\/super-admin\//, // Super Admin module access; the routes themselves allow only a Super Admin session
]
// /api/system is one handler with ?action=: the public status and the secret-protected cron stay open.
const OPEN_SYSTEM_ACTIONS = new Set(['status', 'cron'])
const READS = new Set(['GET', 'HEAD'])

export const failsafeOn = () => String(process.env.MAINTENANCE_BYPASS_SUPERADMIN || '').trim().toLowerCase() === 'true'

// Public images loaded by <img src>, which cannot send a sign-in token: profile photos, patient photos, staff photos and
// game pictures. Reads only, and the ids are unguessable (the same rule as outside maintenance). Without this, a test
// account or Super Admin would see broken pictures (alt text instead of their photo) while maintenance is on.
const OPEN_IMAGES = [
  /^\/api\/profile-photos\/[a-f0-9]{32}$/,
  /^\/api\/patient-photos\/[^/]+$/,
  /^\/api\/employees\/[^/]+\/photo$/,
  /^\/api\/game-assets\/[^/]+$/,
]

export function isOpenRoute(path, query = {}, method = 'GET') {
  if (OPEN.some((re) => re.test(path))) return true
  if (READS.has(method) && OPEN_IMAGES.some((re) => re.test(path))) return true
  return path === '/api/system' && OPEN_SYSTEM_ACTIONS.has(String(query?.action || ''))
}

// The record a write touched: an id in the path, or ?id= / body.id.
export function recordIdOf(req, path) {
  const inPath = path.match(/[a-f0-9]{24}/i)
  if (inPath) return inPath[0]
  const v = [req.query?.id, req.body?.id, req.body?._id].find((x) => typeof x === 'string' && x.length > 0 && x.length <= 64)
  return v || null
}

async function logBypassWrite(db, req, path, who, dt, status) {
  const u = who.user
  await audit(db, {
    user: u, action: 'maintenance_bypass_write', ip: getClientIp(req),
    meta: { tag: 'during maintenance', route: `${req.method} ${path}`, record_id: recordIdOf(req, path), status, downtime_id: String(dt._id) },
    description: `${u.full_name || 'Test account'} (${u.role} test account) made a change during maintenance: ${req.method} ${path}${status >= 400 ? ` (refused, ${status})` : ''}.`,
  }).catch((e) => console.error('maintenance write audit failed:', e.message))
}

export async function maintenanceGate(req, res, next) {
  try {
    if (req.method === 'OPTIONS') return next()
    const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path
    if (!path.startsWith('/api/') || isOpenRoute(path, req.query, req.method)) return next()

    let who
    if (failsafeOn()) {
      who = await peekSession(req)
      if (who?.user?.role === 'Super Admin') return next()
    }

    let dt
    try { dt = await getCurrent(await getDb()) } catch (e) {
      // The maintenance record could not be read: fail open (the normal sign-in checks still apply), never lock everyone out.
      console.error('maintenance gate: could not read the downtime:', e.message)
      return next()
    }
    if (!isDown(dt)) return next()

    if (who === undefined) who = await peekSession(req)
    const bypassMode = who?.user?.maintenance_bypass === true ? await getBypassMode(await getDb()) : 'readonly'
    const m = accessFor(dt, who?.user, who?.session, new Date(), bypassMode)
    if (m.access === 'super' || m.access === 'grace') return next()
    if (m.access === 'bypass') {
      // Tells the browser (and only about this caller) to show the "signed in with a test account" banner.
      res.setHeader('X-Maintenance-Bypass', m.readOnly ? 'read-only' : 'on')
      if (!READS.has(req.method)) {
        if (m.readOnly) {
          return res.status(423).json({ maintenance_readonly: true, code: 'MAINTENANCE_READONLY', error: 'Test accounts are read-only during this update. You can look around, but changes are paused until the update is finished.' })
        }
        const db = await getDb()
        res.on('finish', () => { logBypassWrite(db, req, path, who, dt, res.statusCode) })
      }
      return next()
    }
    const retry = Math.max(30, Math.min(3600, Math.round((dt.endAt.getTime() - Date.now()) / 1000)))
    res.setHeader('Retry-After', String(retry))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(503).json(downtimeBody(dt))
  } catch (err) {
    console.error('maintenance gate error:', err.message)
    return next()
  }
}
