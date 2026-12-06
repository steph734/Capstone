// Getting started step 1, the Upcoming appointment card and the sidebar badge must always agree
// (run with:  npx vitest run api/_lib/patientBookings.test.js).
import { describe, expect, it } from 'vitest'
import { liveBookings, isLiveBooking, hasBooked } from './patientBookings.js'

const now = new Date('2026-12-06T10:00:00Z') // 6 PM in Manila
const day = (d) => new Date(`${d}T00:00:00Z`)
const appt = (extra) => ({ session_date: day('2026-12-07'), start_time: '10:00', status: 'Pending', ...extra })

const CASES = {
  'waiting for payment (awaiting_payment)': [appt({ payment_state: 'awaiting_payment', hold_expires_at: new Date('2026-12-06T12:00:00Z') }), true],
  'payment under review (payment_submitted)': [appt({ payment_state: 'pending_verification', hold_expires_at: new Date('2026-12-07T10:00:00Z') }), true],
  'payment not accepted': [appt({ payment_state: 'awaiting_payment', payment: { status: 'rejected' }, hold_expires_at: new Date('2026-12-07T10:00:00Z') }), true],
  'waiting for the therapist': [appt({ payment_state: 'paid' }), true],
  confirmed: [appt({ status: 'Confirmed' }), true],
  cancelled: [appt({ status: 'Cancelled' }), false],
  declined: [appt({ status: 'Cancelled', decision: 'declined' }), false],
  'expired hold': [appt({ payment_state: 'pending_verification', hold_expires_at: new Date('2026-12-05T00:00:00Z') }), false],
  'expired payment': [appt({ payment_state: 'expired' }), false],
  archived: [appt({ status: 'Confirmed', is_archived: true }), false],
  'time already passed, never confirmed': [appt({ session_date: day('2026-12-01'), payment_state: 'paid' }), false],
}

describe('one source of truth for "booked"', () => {
  for (const [name, [row, live]] of Object.entries(CASES)) {
    it(`${name}: ${live ? 'counts' : 'does not count'}, and step 1, the card and the badge agree`, () => {
      expect(isLiveBooking(row, now)).toBe(live)
      const shown = liveBookings([row], now).length // the Upcoming card and the sidebar badge
      expect(shown > 0).toBe(live)
      expect(hasBooked([row], now)).toBe(live) // Getting started step 1
    })
  }
  it('step 1 is also Done after a completed session, when nothing new is booked', () => {
    expect(hasBooked([appt({ status: 'Completed', session_date: day('2026-11-20') })], now)).toBe(true)
    expect(liveBookings([appt({ status: 'Completed', session_date: day('2026-11-20') })], now)).toEqual([])
  })
  it('shows the soonest booking first and counts them all for the badge', () => {
    const rows = [appt({ status: 'Confirmed', session_date: day('2026-12-10') }), appt({ payment_state: 'paid' }), appt({ status: 'Cancelled' })]
    expect(liveBookings(rows, now).map((x) => x.stage)).toEqual(['awaiting_therapist', 'confirmed'])
  })
})
