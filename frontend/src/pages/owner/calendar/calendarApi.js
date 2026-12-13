import { authFetch } from '../../../utils/session'

// Owner Session calendar API. Who the person is and which branches they own come from the server session; the branch
// switcher is sent as a header by authFetch.
export const getMonth = (month) => authFetch('/api/owner/calendar', { query: { month } })
export const getDay = (date) => authFetch('/api/owner/calendar/day', { query: { date } })
export const previewException = (body) => authFetch('/api/owner/calendar/exceptions', { method: 'POST', body: { ...body, preview: true } })
export const saveException = (body) => authFetch('/api/owner/calendar/exceptions', { method: 'POST', body })
export const reopenDay = (body) => authFetch('/api/owner/calendar/exceptions/reopen', { method: 'POST', body })

export const MORNING = { from: '08:00', to: '12:00' }
export const AFTERNOON = { from: '13:00', to: '17:00' }
export const CLINIC = { from: '08:00', to: '17:00' }
export const REASONS = [['holiday', 'Holiday'], ['emergency', 'Emergency'], ['weather', 'Weather'], ['staff_training', 'Staff training'], ['other', 'Other']]
export const NOTE_MAX = 120

export const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m }
export const fmt12 = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
export const fmtHour = (h) => `${h % 12 || 12} ${h >= 12 ? 'PM' : 'AM'}`
// 30 minute steps inside the clinic day
export const STEPS = Array.from({ length: (toMin(CLINIC.to) - toMin(CLINIC.from)) / 30 + 1 }, (_, i) => { const m = toMin(CLINIC.from) + i * 30; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` })
export const dayTitle = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
export const dayLong = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
export const shortDay = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
export const newRequestId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)
