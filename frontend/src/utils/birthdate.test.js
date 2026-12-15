import { describe, it, expect } from 'vitest'
import { maskDate, parseDate, textOf } from './birthdate'

const type = (keys) => [...keys].reduce((text, k) => maskDate(text + k, text), '')

describe('birthdate typing', () => {
  it('adds the slashes while typing digits, and accepts typed slashes', () => {
    expect(type('03052019')).toBe('03/05/2019')
    expect(type('3/5/2019')).toBe('3/5/2019')
    expect(type('03/05/2019')).toBe('03/05/2019')
  })
  it('lets a slash be deleted', () => {
    expect(maskDate('03', '03/')).toBe('03')
  })
  it('accepts a pasted ISO date', () => {
    expect(maskDate('2019-03-05')).toBe('03/05/2019')
  })
  it('turns only real, past dates into a value', () => {
    expect(parseDate('3/5/2019', '2026-12-15')).toEqual({ iso: '2019-03-05' })
    expect(parseDate('02/30/2019', '2026-12-15').iso).toBe('')
    expect(parseDate('12/16/2026', '2026-12-15').error).toMatch(/future/)
    expect(parseDate('03/05/19', '2026-12-15').iso).toBe('')
    expect(parseDate('03/05/1800', '2026-12-15').iso).toBe('')
  })
  it('shows a stored value as mm/dd/yyyy', () => {
    expect(textOf('2019-03-05')).toBe('03/05/2019')
    expect(textOf('')).toBe('')
  })
})
