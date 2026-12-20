import { describe, it, expect } from 'vitest'
import { toCentavos, parentMessage } from './ReviewPaymentModal'

describe('amount typed from the receipt', () => {
  it('reads whole centavos', () => {
    expect(toCentavos('₱300.00')).toBe(30000)
    expect(toCentavos('300')).toBe(30000)
    expect(toCentavos('1,200.5')).toBe(120050)
  })
  it('refuses anything that is not a clean amount', () => {
    for (const bad of ['', 'abc', '3 0 0x', '300.001', '-5']) expect(toCentavos(bad)).toBe(bad === '' ? null : null)
  })
  it('tells the parent how much is missing', () => {
    expect(parentMessage('amount_less', { received: 20000, expected: 30000 })).toContain('remaining ₱100.00')
  })
})
