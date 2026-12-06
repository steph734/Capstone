import { describe, it, expect } from 'vitest'
import { queryPatients, bookingsOf, splitName, fmtTime, duplicateGroups } from './therapistPatientsQuery.js'

const NOW = Date.parse('2026-12-06T02:00:00Z')
const mk = (id, firstName, lastName, extra = {}) => ({ id, firstName, lastName, diagnosis: 'Autism', noteCount: 0, noteStatus: 'none', nextBooking: null, lastSession: null, upcomingDays: [], pastDays: [], anyDays: [], ...extra })
const withNext = (day) => ({ nextBooking: { date: day, time: '1:00 PM', startAt: `${day}T05:00:00.000Z` }, upcomingDays: [day], anyDays: [day] })
const withLast = (day) => ({ lastSession: { date: day, time: '9:00 AM', startAt: `${day}T01:00:00.000Z` }, pastDays: [day], anyDays: [day] })

describe('helpers', () => {
  it('splits names and formats time', () => {
    expect(splitName('Maria Cruz Santos')).toEqual({ firstName: 'Maria Cruz', lastName: 'Santos' })
    expect(splitName('Ana')).toEqual({ firstName: 'Ana', lastName: '' })
    expect(fmtTime('13:00')).toBe('1:00 PM')
    expect(fmtTime('00:30')).toBe('12:30 AM')
  })
  it('finds the next booking and last session', () => {
    const r = bookingsOf([
      { session_date: '2026-12-10', start_time: '13:00', status: 'Confirmed' },
      { session_date: '2026-12-20', start_time: '10:00', status: 'Pending' },
      { session_date: '2026-11-01', start_time: '09:00', status: 'Completed' },
      { session_date: '2026-12-08', start_time: '09:00', status: 'Cancelled' },
    ], NOW)
    expect(r.nextBooking.date).toBe('2026-12-10')
    expect(r.nextBooking.time).toBe('1:00 PM')
    expect(r.lastSession.date).toBe('2026-11-01')
    expect(r.upcomingDays).toEqual(['2026-12-10', '2026-12-20'])
  })
})

describe('queryPatients', () => {
  const rows = [
    mk('a', 'Ángel', 'Reyes', withNext('2026-12-12')),
    mk('b', 'Bea', 'Cruz', withNext('2026-12-09')),
    mk('c', 'Carlo', 'Abad', withLast('2026-11-20')),
    mk('d', 'Dina', 'Lim'),
  ]
  const names = (o) => o.items.map((r) => r.id).join('')
  it('sorts by name and booking', () => {
    expect(names(queryPatients(rows, { sort: 'firstName_asc' }))).toBe('abcd')
    expect(names(queryPatients(rows, { sort: 'firstName_desc' }))).toBe('dcba')
    expect(names(queryPatients(rows, { sort: 'lastName_asc' }))).toBe('cbda'.replace('bda', 'bda')) // Abad Cruz Lim Reyes
    expect(names(queryPatients(rows, { sort: 'booking_asc' }))).toBe('bacd')
    expect(names(queryPatients(rows, { sort: 'booking_desc' }))).toBe('abcd')
  })
  it('filters by booking type and range', () => {
    expect(names(queryPatients(rows, { bookingType: 'upcoming' }))).toBe('ab')
    expect(names(queryPatients(rows, { bookingType: 'past' }))).toBe('c')
    expect(names(queryPatients(rows, { bookingType: 'none' }))).toBe('cd')
    expect(names(queryPatients(rows, { bookingFrom: '2026-12-10', bookingTo: '2026-12-31' }))).toBe('a')
  })
  it('searches without accents and counts tabs', () => {
    expect(names(queryPatients(rows, { q: 'angel' }))).toBe('a')
    const out = queryPatients([mk('a', 'A', 'A', { noteStatus: 'draft' }), mk('b', 'B', 'B', { noteStatus: 'signed' }), mk('c', 'C', 'C')], { tab: 'needs_signing' })
    expect(out.counts).toEqual({ all: 3, needs_signing: 1, signed: 1, no_notes: 1 })
    expect(out.total).toBe(1)
  })
  it('pages and rejects bad dates', () => {
    const many = Array.from({ length: 21 }, (_, i) => mk(String(i).padStart(2, '0'), `P${String(i).padStart(2, '0')}`, 'X'))
    const out = queryPatients(many, { page: 5, limit: 5 })
    expect(out.pages).toBe(5); expect(out.items).toHaveLength(1); expect(out.total).toBe(21)
    expect(queryPatients(many, { page: 99, limit: 5 }).page).toBe(5)
    expect(queryPatients(many, { bookingFrom: '2026-12-31', bookingTo: '2026-12-01' }).error).toBeTruthy()
    expect(queryPatients(many, { bookingFrom: 'nope' }).error).toBeTruthy()
  })
  it('flags duplicates', () => {
    expect(duplicateGroups([mk('1', 'Ana', 'Cruz'), mk('2', 'ANA', 'cruz'), mk('3', 'Bo', 'Li')])).toHaveLength(1)
  })
})
