// ONE rule for "does this patient have a booking?", used by everything on Patient Home that depends on it:
//   - Getting started, step 1 ("Book your first session") is Done
//   - the Upcoming appointment card shows the booking
//   - the number on the sidebar's Appointments item
// so they can never disagree. Cancelled, declined and expired bookings do not count; every other booking does, whatever
// stage its payment is in (waiting for payment, under review, not accepted, waiting for the therapist, confirmed).
import { stageOf } from './bookingFlowRules.js'

export const LIVE_STAGES = ['awaiting_payment', 'awaiting_payment_check', 'payment_rejected', 'awaiting_therapist', 'confirmed', 'reschedule_requested']
// While a slot is only held (not yet confirmed by a person), the hold running out expires the booking.
const HELD = ['awaiting_payment', 'awaiting_payment_check', 'payment_rejected']

// Booking dates are stored as the UTC calendar day; the time of day is the clinic's (Asia/Manila).
export const sessionStart = (a) => new Date(`${new Date(a.session_date).toISOString().slice(0, 10)}T${a.start_time || '00:00'}:00+08:00`)

export function isLiveBooking(a, now = new Date()) {
  if (!a || a.is_archived) return false
  const stage = stageOf(a)
  if (!LIVE_STAGES.includes(stage)) return false
  if (HELD.includes(stage) && a.hold_expires_at && new Date(a.hold_expires_at) <= now) return false // the hold ran out: expired
  // A booking waiting for a new time stays visible even after the old time has passed.
  if (stage !== 'reschedule_requested' && a.session_date && sessionStart(a) <= now) return false // the time has passed without a session
  return true
}

// The bookings to show, soonest first, each with its stage and start time.
export function liveBookings(rows, now = new Date()) {
  return rows.filter((a) => isLiveBooking(a, now)).map((a) => ({ a, stage: stageOf(a), at: a.session_date ? sessionStart(a) : now })).sort((x, y) => x.at - y.at)
}

// Step 1 is Done when there is a live booking, or a first session has already been completed.
export const hasBooked = (rows, now = new Date()) => liveBookings(rows, now).length > 0 || rows.some((a) => !a.is_archived && stageOf(a) === 'completed')
