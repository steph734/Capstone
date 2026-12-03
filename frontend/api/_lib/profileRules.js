// Profile validation, shared by the server and the browser.
import { cleanAvailability } from './weeklyHours.js'

export const ABOUT_MAX = 300
export const BIO_MAX = 400
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024
export const PHOTO_MAX_SIDE = 512

export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim())
// Philippine mobile: +63 9XX XXX XXXX or 09XX XXX XXXX (spaces and dashes allowed).
export const isPhMobile = (v) => /^(\+63|0)9\d{9}$/.test(String(v || '').replace(/[\s-]/g, ''))

export const EDITABLE = {
  Owner: ['full_name', 'phone', 'about', 'business_name', 'business_license', 'address', 'address_line1', 'address_line2', 'lat', 'lng'],
  Manager: ['full_name', 'phone'],
  Therapist: ['full_name', 'phone', 'specialization', 'years_of_experience', 'bio', 'availability'],
  Patient: ['full_name', 'phone', 'date_of_birth', 'school', 'about'],
}
const LIMITS = { business_name: 120, business_license: 60, address: 200, address_line1: 120, address_line2: 120, specialization: 80, school: 120, bio: BIO_MAX }

// 'YYYY-MM-DD' that is a real day, not in the future and not before 1900.
export function isBirthDate(v, now = new Date()) {
  const d = new Date(`${v}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '1900-01-01' && d <= now
}
export function ageOn(birthdate, now = new Date()) {
  const b = new Date(birthdate)
  if (!birthdate || Number.isNaN(b.getTime())) return null
  const today = new Date(now.getTime() + 8 * 3600000) // Asia/Manila
  const had = today.getUTCMonth() > b.getUTCMonth() || (today.getUTCMonth() === b.getUTCMonth() && today.getUTCDate() >= b.getUTCDate())
  return today.getUTCFullYear() - b.getUTCFullYear() - (had ? 0 : 1)
}

// -> { value, fields }  `value` holds only the sent fields this role may change; '' means "clear it".
export function validateProfile(input, role) {
  const allowed = EDITABLE[role] || []
  const value = {}
  const fields = {}
  for (const [key, raw] of Object.entries(input || {})) {
    if (!allowed.includes(key)) { fields[key] = 'You cannot change this field.'; continue }
    if (key === 'availability') {
      const a = cleanAvailability(raw)
      if (a.error) fields[key] = a.error
      else value[key] = a.value
      continue
    }
    // Map pin of the Owner's main branch: a number in range, or '' / null to clear it.
    if (key === 'lat' || key === 'lng') {
      if (raw === '' || raw == null) { value[key] = ''; continue }
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
      const max = key === 'lat' ? 90 : 180
      if (!Number.isFinite(n) || n < -max || n > max) fields[key] = key === 'lat' ? 'Latitude is a number from -90 to 90.' : 'Longitude is a number from -180 to 180.'
      else value[key] = n
      continue
    }
    if (key === 'years_of_experience') {
      const n = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN
      if (!Number.isInteger(n) || n < 0 || n > 60) fields[key] = 'Enter whole years from 0 to 60.'
      else value[key] = n
      continue
    }
    if (typeof raw !== 'string') { fields[key] = 'Enter text.'; continue }
    const v = raw.trim()
    if (key === 'full_name' && (v.length < 2 || v.length > 80)) fields[key] = 'Use 2 to 80 characters.'
    else if (key === 'phone' && v && !isPhMobile(v)) fields[key] = 'Use a Philippine mobile number: +63 9XX XXX XXXX or 09XX XXX XXXX.'
    else if (key === 'about' && v.length > ABOUT_MAX) fields[key] = `Keep this to ${ABOUT_MAX} characters.`
    else if (key === 'date_of_birth' && !isBirthDate(v)) fields[key] = 'Enter a valid date of birth.'
    else if (LIMITS[key] && v.length > LIMITS[key]) fields[key] = `Keep this to ${LIMITS[key]} characters.`
    else value[key] = v
  }
  return { value, fields }
}

// Width and height from the file's own bytes (PNG header, or the JPEG frame marker). null when unreadable.
export function imageSize(b) {
  if (!b || b.length < 24) return null
  if (b[0] === 0x89 && b[1] === 0x50) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null
    const m = b[i + 1]
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd9) || m === 0xff) { i += m === 0xff ? 1 : 2; continue }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return null
}
