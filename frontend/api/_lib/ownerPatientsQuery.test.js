import { describe, it, expect } from 'vitest'
import { queryPatients, fold } from './routes/owner-patients.js'

const P = (id, firstName, lastName, extra = {}) => ({ id, firstName, lastName, name: `${firstName} ${lastName}`, status: 'Active', branch: 'Main', condition: '', guardian: '', bookingDays: [], ...extra })
const list = [
  P('1', 'Bea', 'Mendoza', { status: 'New' }),
  P('2', 'Ángel', 'Cruz', { bookingDays: ['2026-12-08'], condition: 'ADHD' }),
  P('3', 'carlo', 'Reyes', { bookingDays: ['2026-11-20'], branch: 'Cebu' }),
  P('4', 'Alvrine', 'Santiago', { guardian: 'Maria Santiago' }),
  P('5', 'Dana', 'Lim', { status: 'Inactive' }),
]
const names = (r) => r.items.map((x) => x.firstName)

describe('queryPatients', () => {
  it('sorts case- and accent-insensitively, both name fields, both directions', () => {
    expect(names(queryPatients(list, { sort: 'firstName_asc', limit: 10 }))).toEqual(['Alvrine', 'Ángel', 'Bea', 'carlo', 'Dana'])
    expect(names(queryPatients(list, { sort: 'firstName_desc', limit: 10 }))).toEqual(['Dana', 'carlo', 'Bea', 'Ángel', 'Alvrine'])
    expect(names(queryPatients(list, { sort: 'lastName_asc', limit: 10 }))).toEqual(['Ángel', 'Dana', 'Bea', 'carlo', 'Alvrine'])
    expect(names(queryPatients(list, { sort: 'lastName_desc', limit: 10 }))).toEqual(['Alvrine', 'carlo', 'Bea', 'Dana', 'Ángel'])
  })
  it('breaks ties by the other name, then id, so pages are stable', () => {
    const twins = [P('b', 'Sam', 'Lee'), P('a', 'Sam', 'Lee'), P('c', 'Sam', 'Adams')]
    expect(queryPatients(twins, { limit: 10 }).items.map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
  it('pages the result and clamps the page number', () => {
    const r = queryPatients(list, { page: 2, limit: 2 })
    expect(r).toMatchObject({ total: 5, page: 2, pages: 3 })
    expect(names(r)).toEqual(['Bea', 'carlo'])
    expect(queryPatients(list, { page: 99, limit: 2 }).page).toBe(3)
  })
  it('filters by status, branch and search (accent-free)', () => {
    expect(queryPatients(list, { status: 'New' }).total).toBe(1)
    expect(queryPatients(list, { branch: 'Cebu' }).total).toBe(1)
    expect(queryPatients(list, { q: 'angel' }).total).toBe(1)
    expect(queryPatients(list, { q: 'adhd' }).total).toBe(1)
    expect(queryPatients(list, { q: 'maria' }).total).toBe(1)
  })
  it('booking date: any appointment inside the range, inclusive', () => {
    expect(queryPatients(list, { bookingFrom: '2026-12-07', bookingTo: '2026-12-13' }).total).toBe(1)
    expect(queryPatients(list, { bookingFrom: '2026-11-20', bookingTo: '2026-11-20' }).total).toBe(1)
    expect(queryPatients(list, { bookingFrom: '2026-12-09' }).total).toBe(0)
  })
  it('rejects a backwards or malformed range', () => {
    expect(queryPatients(list, { bookingFrom: '2026-12-13', bookingTo: '2026-12-07' }).error).toMatch(/cannot be after/)
    expect(queryPatients(list, { bookingFrom: 'nope' }).error).toMatch(/valid date/)
  })
  it('fold removes accents and case', () => { expect(fold(' Ñandú ')).toBe('nandu') })
})
