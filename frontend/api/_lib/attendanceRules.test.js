import { describe, it, expect } from 'vitest'
import { timingIn, timingOut, lateStreak, absentDays, leaveDaySet, secOfDay, dateList, isWorkday } from './attendanceRules.js'

const at = (key, hms) => new Date(`${key}T${hms}+08:00`)
const map = (o) => new Map(Object.entries(o).map(([k, v]) => [k, at(k, v)]))

describe('attendance rules', () => {
  it('times in and out', () => {
    expect(timingIn(secOfDay(at('2026-12-23', '07:46:00')))).toBe('early')
    expect(timingIn(secOfDay(at('2026-12-23', '08:00:00')))).toBe('on_time')
    expect(timingIn(secOfDay(at('2026-12-23', '08:00:01')))).toBe('late')
    expect(timingOut(secOfDay(at('2026-12-23', '17:12:00')))).toBe('done')
    expect(timingOut(secOfDay(at('2026-12-23', '15:40:00')))).toBe('leaving_early')
  })
  it('counts 5 late days in a row, skipping the weekend', () => {
    const t = map({ '2026-12-14': '08:10:00', '2026-12-15': '08:20:00', '2026-12-16': '08:05:00', '2026-12-17': '08:30:00', '2026-12-18': '08:14:00' })
    const r = lateStreak({ today: '2026-12-21', timeIn: t })
    expect(r.count).toBe(5)
    expect(r.dates[0]).toBe('2026-12-14')
  })
  it('an on-time day breaks the streak, approved leave does not', () => {
    const t = map({ '2026-12-15': '08:20:00', '2026-12-16': '07:55:00', '2026-12-17': '08:30:00', '2026-12-18': '08:14:00' })
    expect(lateStreak({ today: '2026-12-18', timeIn: t }).count).toBe(2)
    const t2 = map({ '2026-12-15': '08:20:00', '2026-12-17': '08:30:00', '2026-12-18': '08:14:00' })
    expect(lateStreak({ today: '2026-12-18', timeIn: t2, approvedLeave: new Set(['2026-12-16']) }).count).toBe(3)
  })
  it('finds absent days without leave', () => {
    const timeIn = map({ '2026-12-14': '08:00:00', '2026-12-15': '08:00:00', '2026-12-16': '08:00:00' })
    const d = absentDays({ today: '2026-12-22', from: '2026-12-14', timeIn })
    expect(d).toEqual(['2026-12-17', '2026-12-18', '2026-12-21'])
    const leave = leaveDaySet([{ start_date: new Date('2026-12-17T00:00:00Z'), end_date: new Date('2026-12-18T00:00:00Z'), status: 'pending' }], ['pending', 'approved'])
    expect(absentDays({ today: '2026-12-22', from: '2026-12-14', timeIn, leave })).toEqual(['2026-12-21'])
    expect(isWorkday('2026-12-19')).toBe(false)
  })
  it('lists dates', () => { expect(dateList(['2026-12-17', '2026-12-18', '2026-12-21'])).toBe('Dec 17, Dec 18 and Dec 21') })
})
