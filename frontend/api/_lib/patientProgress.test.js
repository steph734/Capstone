import { describe, it, expect } from 'vitest'
import { scoreOf, skillPercents, badgeHint, weekdayBars, paoLine } from './patientProgress.js'

const game = (id, gains) => [id, { _id: id, stat_gains: gains }]

describe('scoreOf', () => {
  it('uses correct/attempts, falls back to stars, else null', () => {
    expect(scoreOf({ result: { correct: 8, attempts: 10 } })).toBe(80)
    expect(scoreOf({ result: { stars: 3 } })).toBe(100)
    expect(scoreOf({ result: {} })).toBeNull()
  })
})

describe('skillPercents', () => {
  it('averages scores per skill and is 0 when nothing was played', () => {
    const games = new Map([game('g1', { memory: 2, focus: 2 }), game('g2', { memory: 1 })])
    const sessions = [
      { game_id: 'g1', result: { correct: 10, attempts: 10 } },
      { game_id: 'g2', result: { correct: 5, attempts: 10 } },
    ]
    const out = Object.fromEntries(skillPercents(sessions, games).map((s) => [s.key, s.percent]))
    expect(out.memory).toBe(75)
    expect(out.focus).toBe(100)
    expect(out.speed).toBe(0)
    expect(skillPercents([], games).every((s) => s.percent === 0)).toBe(true)
  })
})

describe('badgeHint', () => {
  it('says what to do, positively', () => {
    expect(badgeHint({ criteria: { type: 'complete_any_game', value: 1 } })).toBe('Play your first game.')
    expect(badgeHint({ criteria: { type: 'complete_any_game', value: 5 } })).toBe('Finish 5 games.')
    expect(badgeHint({ criteria: { type: 'complete_specific_game' } }, 'Rhyme Time')).toBe('Finish Rhyme Time.')
    expect(badgeHint({ criteria: { type: 'reach_level', value: 3 } })).toBe('Reach Level 3.')
    expect(badgeHint({})).toBe('Keep playing!')
  })
})

describe('weekdayBars', () => {
  it('buckets by weekday, Monday first', () => {
    const dayOf = (d) => d // sessions carry the weekday number directly
    const bars = weekdayBars([{ completed_at: 1 }, { completed_at: 1 }, { completed_at: 0 }], dayOf)
    expect(bars.map((b) => b.day).join('')).toBe('MTWTFSS')
    expect(bars[0].games).toBe(2) // Monday
    expect(bars[6].games).toBe(1) // Sunday
  })
})

describe('paoLine', () => {
  it('is warm in each state', () => {
    expect(paoLine({ firstName: 'Ejayy', playedToday: false, playedInRange: false, range: 'week' })).toBe("Let's play a game together, Ejayy!")
    expect(paoLine({ firstName: 'Ejayy', playedToday: true, playedInRange: true, range: 'week' })).toBe('Great job today, Ejayy! Want to try one more?')
  })
})
