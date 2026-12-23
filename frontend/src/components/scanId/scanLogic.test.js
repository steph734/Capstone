import { describe, it, expect } from 'vitest'
import { describeResult, dateList, skinShare, BRICKPATH_CODE } from './scanLogic'

describe('scan logic', () => {
  it('maps each timing to a pose and a line', () => {
    expect(describeResult({ action: 'in', timing: 'early' })).toMatchObject({ pose: 'pao-scan-early', text: 'You are too early. Keep it up!', chip: 'Early' })
    expect(describeResult({ action: 'in', timing: 'late' })).toMatchObject({ pose: 'pao-scan-late', tone: 'warn' })
    expect(describeResult({ action: 'out', timing: 'done' })).toMatchObject({ pose: 'pao-scan-timeout', chip: 'Done' })
    expect(describeResult({ action: 'out', timing: 'leaving_early' })).toMatchObject({ pose: 'pao-scan-leaving-early' })
    expect(describeResult({ action: 'in', timing: 'on_time' }).text).toBe('On time. Good job!')
  })
  it('shows the alert cards and the warning pose', () => {
    const r = describeResult({ action: 'in', timing: 'late', lateStreak: 5, lateDates: ['2026-12-14', '2026-12-18'] })
    expect(r.pose).toBe('pao-scan-warn')
    expect(r.alerts[0].title).toBe('Late 5 days in a row')
    const a = describeResult({ action: 'in', timing: 'late', absentDays: ['2026-12-17', '2026-12-18', '2026-12-21'] })
    expect(a.text).toBe('You were absent 3 days without leave. Please send a leave request.')
    expect(a.tone).toBe('bad')
  })
  it('lists dates', () => { expect(dateList(['2026-12-17', '2026-12-18', '2026-12-21'])).toBe('Dec 17, Dec 18 and Dec 21') })
  it('only BrickPath codes pass', () => {
    expect(BRICKPATH_CODE.test('BRICKPATH-T-893848')).toBe(true)
    expect(BRICKPATH_CODE.test('123456789')).toBe(false)
  })
  it('skin share', () => {
    const w = 8, h = 8, px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i += 1) { px[i * 4] = 220; px[i * 4 + 1] = 160; px[i * 4 + 2] = 130; px[i * 4 + 3] = 255 }
    expect(skinShare(px, w, h)).toBeGreaterThan(0.9)
    px.fill(20)
    expect(skinShare(px, w, h)).toBe(0)
  })
})
