import { authFetch } from '../utils/session'

export const DOWNTIME_EVENT = 'tp:downtime' // fired when any call gets 503 SYSTEM_DOWNTIME (see installAuthFetch / authFetch / Login)
export const GRACE_MS = 5 * 60 * 1000
export const COUNTDOWN_MS = 5 * 60 * 1000

export const BYPASS_EVENT = 'tp:maintenance-bypass' // the server let this test account through (header X-Maintenance-Bypass)
export const READONLY_EVENT = 'tp:maintenance-readonly' // 423 { maintenance_readonly: true }

const fire = (name, detail) => { try { window.dispatchEvent(new CustomEvent(name, { detail })) } catch { /* ignore */ } }
export const notifyDowntime = (detail = {}) => fire(DOWNTIME_EVENT, detail)
export const notifyBypass = (mode) => fire(BYPASS_EVENT, { mode })
export const notifyReadOnly = (message) => fire(READONLY_EVENT, { message })

// A 503 / 423 / bypass header from our API, turned into the events above. Never throws.
export function watchMaintenance(res, data) {
  try {
    const mode = res.headers?.get?.('x-maintenance-bypass')
    if (mode) notifyBypass(mode)
    if (res.status === 503 && (data?.maintenance === true || data?.code === 'SYSTEM_DOWNTIME')) notifyDowntime({ endAt: data.ends_at || data.endAt || null, title: data.title || null, message: data.message || null })
    if (res.status === 423 && (data?.maintenance_readonly === true || data?.readOnly === true)) notifyReadOnly(data.error)
    if (res.status === 403 && data?.blockedInViewAs === true) notifyReadOnly(data.error) // Super Admin view: hard block
  } catch { /* ignore */ }
}

// Does THIS signed-in person get through right now? 503 (via the events above) when they do not.
export const fetchMaintenanceMe = () => authFetch('/api/maintenance/me')

// Public status. `offset` = serverTime - this browser's clock, so every countdown uses SERVER time and changing the
// computer clock cannot break it. If a CDN served a cached copy, the Age header says how old it is.
export async function fetchStatus({ fresh = false } = {}) {
  const res = await fetch(`/api/system?action=status${fresh ? '&fresh=1' : ''}`, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`status ${res.status}`)
  const data = await res.json()
  const age = Number(res.headers.get('age')) || 0
  return { ...data, offset: Date.parse(data.serverTime) + age * 1000 - Date.now() }
}

// Super Admin calls (the server answers 403 to anyone else).
export const sys = (action, { method = 'GET', id, body } = {}) =>
  authFetch(`/api/system?action=${action}${id ? `&id=${id}` : ''}`, { method, body })

export const askForGrace = () => authFetch('/api/system?action=busy', { method: 'POST', body: {} }).catch(() => null)

// Which audience flag a role belongs to (who is NOTIFIED; during the downtime itself everyone is blocked).
export const audienceKey = (role) => (role === 'Owner' || role === 'Manager' ? 'owners' : role === 'Therapist' ? 'therapists' : role === 'Patient' || role === 'Guardian' ? 'patients' : null)
export const isAffected = (role, audience) => { const k = audienceKey(role); return !!(k && audience?.[k]) }
