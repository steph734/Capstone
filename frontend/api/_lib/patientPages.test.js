// Therapist / Patient profile rules and the Patient Home page rules.
import { describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

vi.mock('./brevo.js', () => ({ sendEmail: async () => ({}) }))
vi.mock('./session.js', () => ({ requireSession: async () => null, getClientIp: () => 't', revokeSession: async () => {} }))

const { validateProfile, ageOn } = await import('./profileRules.js')
const { insideWeeklyHours, cleanAvailability } = await import('./weeklyHours.js')
const { upcomingOf, greetingFor, streakOf, daysBetween, icsFor, clinicHoursToday } = await import('./patientHome.js')
const { splitName } = await import('./profileClinical.js')
const { isSelf } = await import('./patientRecord.js')
const { forged } = await import('./routes/profile.js')

describe('locked fields', () => {
  it('a therapist cannot change license, branch, role, status or ratings', () => {
    for (const key of ['license', 'prc_number', 'branch_id', 'role', 'status', 'rating', 'email', 'about']) expect(validateProfile({ [key]: 'x' }, 'Therapist').fields[key]).toBeTruthy()
    expect(validateProfile({ specialization: 'OT', years_of_experience: '7', bio: 'Hi' }, 'Therapist')).toEqual({ value: { specialization: 'OT', years_of_experience: 7, bio: 'Hi' }, fields: {} })
    expect(validateProfile({ bio: 'x'.repeat(401) }, 'Therapist').fields.bio).toBeTruthy()
  })
  it('a patient cannot change diagnosis, therapist or guardian', () => {
    for (const key of ['diagnosis', 'condition', 'therapist', 'guardian_first_name', 'guardian_email', 'specialization']) expect(validateProfile({ [key]: 'x' }, 'Patient').fields[key]).toBeTruthy()
    expect(validateProfile({ date_of_birth: '2030-01-01' }, 'Patient').fields.date_of_birth).toBeTruthy()
    expect(validateProfile({ date_of_birth: '2012-02-30' }, 'Patient').fields.date_of_birth).toBeTruthy()
    expect(validateProfile({ date_of_birth: '2012-03-12', school: 'MSHS' }, 'Patient').fields).toEqual({})
  })
  it('another patient or employee id is forged', () => {
    const me = { _id: new ObjectId() }
    expect(forged({ body: { patient_id: String(new ObjectId()) } }, me, { patient: String(new ObjectId()) })).toBe(true)
    expect(forged({ query: { employeeId: 'abc' } }, me, { employee: 'def' })).toBe(true)
    expect(forged({ query: { patientId: 'p1' } }, me, { patient: 'p1' })).toBe(false)
  })
  it('computes age on the Manila calendar and keeps compound last names', () => {
    expect(ageOn('2012-03-12', new Date('2026-03-11T17:00:00Z'))).toBe(14)
    expect(splitName('Juan Dela Cruz', 'Dela Cruz')).toEqual({ first_name: 'Juan', last_name: 'Dela Cruz' })
    expect(splitName('Dr. Edward Briones', '')).toEqual({ first_name: 'Edward', last_name: 'Briones' })
    expect(isSelf({ first_name: 'Alvrine', last_name: 'Santiago' }, { full_name: 'Stephen Tatel' })).toBe(false)
  })
})

describe('weekly hours', () => {
  const week = cleanAvailability([{ day: 'Mon', start: '08:00', end: '12:00' }]).value
  it('limits bookings only once hours are set', () => {
    expect(insideWeeklyHours([], '2026-11-30', '20:00', '21:00')).toBe(true)
    expect(insideWeeklyHours(week, '2026-11-30', '08:00', '09:00')).toBe(true) // a Monday
    expect(insideWeeklyHours(week, '2026-11-30', '13:00', '14:00')).toBe(false)
    expect(insideWeeklyHours(week, '2026-12-01', '08:00', '09:00')).toBe(false) // Tuesday is off
  })
  it('rejects an end before the start', () => {
    expect(cleanAvailability([{ day: 'Mon', start: '12:00', end: '08:00' }]).error).toBeTruthy()
  })
})

describe('patient home', () => {
  const now = new Date('2026-11-29T05:00:00Z') // 1 PM in Manila
  const appt = (date, start, extra = {}) => ({ _id: new ObjectId(), session_date: new Date(`${date}T00:00:00Z`), start_time: start, status: 'Confirmed', ...extra })
  it('never shows a past, cancelled or expired appointment (an unpaid hold still counts)', () => {
    const rows = [
      appt('2026-06-29', '10:00'), appt('2026-11-29', '12:00'),
      appt('2026-12-05', '10:00', { status: 'Cancelled' }),
      appt('2026-12-04', '10:00', { status: 'Pending', payment_state: 'awaiting_payment' }),
      appt('2026-12-03', '10:00', { status: 'Pending', payment_state: 'pending_verification', hold_expires_at: new Date('2026-11-28T00:00:00Z') }),
      appt('2026-12-02', '10:00'), appt('2026-11-29', '14:00', { status: 'Pending', payment_state: 'paid' }),
    ]
    const list = upcomingOf(rows, now)
    expect(list.map((x) => x.stage)).toEqual(['awaiting_therapist', 'confirmed', 'awaiting_payment'])
    expect(daysBetween('2026-11-29', '2026-12-02')).toBe(3)
  })
  it('greets and counts the streak on the Manila day', () => {
    expect(greetingFor(now)).toBe('Good afternoon')
    expect(greetingFor(new Date('2026-11-28T20:00:00Z'))).toBe('Good morning')
    expect(streakOf([new Date('2026-11-28T02:00:00Z'), new Date('2026-11-27T02:00:00Z')], now)).toBe(2)
    expect(streakOf([new Date('2026-11-26T02:00:00Z')], now)).toBe(0)
  })
  it('shows clinic hours only when they exist', () => {
    expect(clinicHoursToday(null, now)).toBe(null)
    expect(clinicHoursToday({ sun: { open: false } }, now)).toBe('Closed today')
    expect(clinicHoursToday({ sun: { open: true, from: '08:00', to: '18:00' } }, now)).toBe('Open now, until 6:00 PM')
  })
  it('writes the calendar file in UTC', () => {
    const ics = icsFor({ date: '2026-12-02', start: '10:00', end: '11:00', service: 'Occupational Therapy', therapist: 'Edward Briones', branch: 'Davao, Main' }, { id: 'a1', now })
    expect(ics).toContain('DTSTART:20261202T020000Z')
    expect(ics).toContain('LOCATION:Davao\\, Main')
  })
})
