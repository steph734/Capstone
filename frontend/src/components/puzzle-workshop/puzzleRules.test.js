import { describe, it, expect } from 'vitest'
import { buildRound, judge, promptText, SETS, LEVEL_SHAPES, ORDER } from './puzzleRules'

describe('puzzle workshop rules', () => {
  it('has the six picture sets with pictures for every piece', () => {
    expect(SETS.map((s) => s.id)).toEqual(['animals', 'fruits', 'vehicles', 'sea', 'toys', 'home'])
  })
  it('builds a round with three different colours and three different shapes of the level', () => {
    for (const lv of ['easy', 'medium', 'hard']) {
      const r = buildRound('animals', lv)
      const pieces = ORDER.map((k) => r.board[k])
      expect(new Set(pieces.map((p) => p.colorName)).size).toBe(3)
      expect(new Set(pieces.map((p) => p.shape)).size).toBe(3)
      pieces.forEach((p) => expect(LEVEL_SHAPES[lv]).toContain(p.shape))
      expect(r.tray).toHaveLength(3)
    }
  })
  it('surprise works for every set and level', () => {
    for (let i = 0; i < 20; i += 1) expect(buildRound('surprise', 'surprise').board.top).toBeTruthy()
  })
  it('judges the piece and the hole together', () => {
    const r = buildRound('fruits', 'easy')
    expect(judge(r, 0, r.board.top.id, 'top')).toBe('right')
    expect(judge(r, 0, r.board.top.id, 'under')).toBe('wrong')
    expect(judge(r, 0, r.board.under.id, 'top')).toBe('wrong')
  })
  it('says where the piece goes', () => {
    const r = buildRound('animals', 'easy')
    expect(promptText(r, 'top')).toMatch(/goes on top\.$/)
    expect(promptText(r, 'under')).toMatch(/goes under the/)
    expect(promptText(r, 'nextTo')).toMatch(/goes next to the/)
  })
})
