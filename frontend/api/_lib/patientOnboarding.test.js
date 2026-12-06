// Getting started: how each step is judged, and the one-time XP award.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

const profile = { level: 1, xp: 0, total_xp: 0, save: async () => {} }
vi.mock('./models/paoProfile.js', () => ({ PaoProfile: { findOneAndUpdate: async () => profile } }))
vi.mock('./entitlements.js', () => ({ clinicHasFeature: async () => true }))
vi.mock('./resolvePatient.js', () => ({ pickPatientByEmail: async () => null }))

const { stepsFrom, countsAsBooked, onboardingFor, completeOnboarding } = await import('./patientOnboarding.js')

const now = new Date('2026-11-29T05:00:00Z')
const booked = { status: 'Pending', payment_state: 'pending_verification', hold_expires_at: new Date('2026-11-30T00:00:00Z') }

describe('steps', () => {
  it('counts only a real booking', () => {
    expect(countsAsBooked(booked, now)).toBe(true)
    expect(countsAsBooked({ status: 'Confirmed' }, now)).toBe(true)
    // Any booking that is not cancelled or expired counts, whatever stage its payment is in (the Upcoming card shows the same ones).
    expect(countsAsBooked({ status: 'Pending', payment_state: 'awaiting_payment', payment: { status: 'rejected' } }, now)).toBe(true) // payment not accepted
    expect(countsAsBooked({ status: 'Pending', payment_state: 'awaiting_payment' }, now)).toBe(true) // waiting for payment
    expect(countsAsBooked({ status: 'Cancelled', decision: 'declined' }, now)).toBe(false)
    expect(countsAsBooked({ ...booked, hold_expires_at: new Date('2026-11-28T00:00:00Z') }, now)).toBe(false)
  })
  it('needs both phone and about, and leaves games out when the plan has none', () => {
    const base = { appointments: [], finishedGames: 0 }
    expect(stepsFrom({ ...base, user: { phone: '09171234567' } }).map((s) => s.done)).toEqual([false, false, false])
    expect(stepsFrom({ ...base, user: { phone: '09171234567', about: 'Hi' } }).at(-1).done).toBe(true)
    expect(stepsFrom({ ...base, user: {}, gamesEnabled: false }).map((s) => s.key)).toEqual(['book', 'profile'])
  })
})

describe('award', () => {
  let user, appointments, games, db
  beforeEach(() => {
    Object.assign(profile, { level: 1, xp: 0, total_xp: 0 })
    user = { _id: new ObjectId(), full_name: 'A B', email: 'a@b.ph', phone: '09171234567', about: 'Hi' }
    appointments = [{ status: 'Confirmed' }]
    games = 1
    const record = { _id: new ObjectId(), first_name: 'A', last_name: 'B' }
    let flagged = false
    db = { collection: (n) => ({
      find: () => ({ toArray: async () => (n === 'patients' ? [record] : appointments) }),
      countDocuments: async () => games,
      updateOne: async (q) => {
        if (q.onboarding_completed_at && flagged) return { modifiedCount: 0 }
        flagged = true; return { modifiedCount: 1 }
      },
    }) }
  })
  it('awards 50 XP exactly once, even for two requests at the same time', async () => {
    const both = await Promise.all([completeOnboarding(db, user, now), completeOnboarding(db, user, now)])
    expect(both.map((r) => r.awarded).sort()).toEqual([0, 50])
    expect(profile.total_xp).toBe(50)
    expect(await completeOnboarding(db, { ...user, onboarding_completed_at: now }, now)).toEqual({ already: true, awarded: 0 })
  })
  it('refuses unfinished steps', async () => {
    games = 0
    await expect(completeOnboarding(db, user, now)).rejects.toMatchObject({ code: 'STEPS_INCOMPLETE' })
    expect(profile.total_xp).toBe(0)
  })
  it('never shows the checklist again, or to someone with past sessions', async () => {
    expect((await onboardingFor(db, { ...user, onboarding_completed_at: now, phone: '' }, { now })).show).toBe(false)
    appointments = [{ status: 'Completed' }]
    expect((await onboardingFor(db, user, { now })).show).toBe(false)
  })
})
