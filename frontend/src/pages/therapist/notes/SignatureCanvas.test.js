import { describe, it, expect } from 'vitest'
import { strokeLength, hasRealSignature } from './SignatureCanvas.jsx'

describe('signature length rule', () => {
  it('rejects an empty canvas and a single dot', () => {
    expect(hasRealSignature([])).toBe(false)
    expect(hasRealSignature([[[0.5, 0.5]]])).toBe(false)
    expect(hasRealSignature([[[0.5, 0.5], [0.505, 0.5]]])).toBe(false)
  })
  it('accepts a real stroke, and counts several strokes together', () => {
    expect(hasRealSignature([[[0.1, 0.5], [0.4, 0.3], [0.7, 0.6]]])).toBe(true)
    expect(strokeLength([[[0, 0], [0.1, 0]], [[0, 0], [0.1, 0]]])).toBeCloseTo(80)
    expect(hasRealSignature([[[0, 0], [0.1, 0]], [[0, 0], [0.1, 0]]])).toBe(true)
  })
})
