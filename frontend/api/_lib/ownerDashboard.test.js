import { describe, expect, it } from 'vitest'
import { manilaDay, addDays, monthKeys, weekStartOf, salesDelta, dayStart } from './ownerDashboard.js'
import { niceMax } from '../../src/pages/owner/dashboard/DashboardWidgets.jsx'

describe('Manila boundaries', () => {
  it('the last evening of a month is still that month; midnight starts the next', () => {
    expect(manilaDay(new Date('2026-11-30T15:59:59Z'))).toBe('2026-11-30')
    expect(manilaDay(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12-01')
    expect(dayStart('2026-12-01').toISOString()).toBe('2026-11-30T16:00:00.000Z')
  })
  it('months, days and Monday-based weeks', () => {
    expect(monthKeys('2027-01-01', 3)).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30')
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23') // a Sunday belongs to the week that began on Monday
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30')
  })
})

describe('sales delta pill', () => {
  it('Down, Up, New, no change, or hidden; never a red tone', () => {
    expect(salesDelta(255000, 560000)).toMatchObject({ text: 'Down 54%', tone: 'down' })
    expect(salesDelta(112, 100)).toMatchObject({ text: 'Up 12%', tone: 'up' })
    expect(salesDelta(100, 0)).toMatchObject({ text: 'New' })
    expect(salesDelta(100, 100)).toMatchObject({ text: 'No change', tone: 'flat' })
    expect(salesDelta(0, 0)).toBeNull()
  })
})

describe('chart axis', () => {
  it('rounds up to a friendly number and never divides by zero', () => {
    expect(niceMax(5600)).toBe(6000)
    expect(niceMax(1400)).toBe(1500)
    expect(niceMax(0)).toBe(1)
  })
})
