// Pure helpers for the patient "My Progress" page (routes/patient-progress.js).
// Everything here is derived from stored game records; nothing is invented.
import { statGainsForGame } from './paoProgression.js'

export const SKILLS = [
  { key: 'intelligence', label: 'Thinking' },
  { key: 'focus', label: 'Focus' },
  { key: 'resistance', label: 'Listening and speaking' },
  { key: 'creativity', label: 'Creativity' },
  { key: 'speed', label: 'Speed' },
  { key: 'memory', label: 'Memory' },
]
export const SKILL_LABEL = Object.fromEntries(SKILLS.map((s) => [s.key, s.label]))

// 0-100 score of one finished game, or null when the record has nothing to score.
export function scoreOf(session) {
  const r = session?.result || {}
  if (r.attempts > 0 && r.correct != null) return Math.max(0, Math.min(100, (r.correct / r.attempts) * 100))
  if (r.stars > 0) return Math.max(0, Math.min(100, (r.stars / 3) * 100))
  return null
}

// The skills a game trains = the stats it gives a gain to.
export function skillKeysOf(game) {
  const gains = statGainsForGame(game || {})
  return SKILLS.map((s) => s.key).filter((k) => (gains[k] || 0) > 0)
}

// Average score per skill over the given completed sessions. 0 when nothing was played.
export function skillPercents(sessions, gameById) {
  const sum = Object.fromEntries(SKILLS.map((s) => [s.key, 0]))
  const n = Object.fromEntries(SKILLS.map((s) => [s.key, 0]))
  for (const s of sessions) {
    const score = scoreOf(s)
    if (score == null) continue
    for (const k of skillKeysOf(gameById.get(String(s.game_id)))) { sum[k] += score; n[k] += 1 }
  }
  return SKILLS.map((s) => ({ key: s.key, label: s.label, percent: n[s.key] ? Math.round(sum[s.key] / n[s.key]) : 0 }))
}

// Short, positive "what to do" line for a badge's rule. `gameName` resolves complete_specific_game.
export function badgeHint(badge, gameName) {
  const c = badge?.criteria || {}
  const v = Number(c.value) || 0
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  switch (c.type) {
    case 'complete_any_game': return v > 1 ? `Finish ${plural(v, 'game')}.` : 'Play your first game.'
    case 'complete_specific_game': return gameName ? `Finish ${gameName}.` : 'Finish this game.'
    case 'perfect_score': return 'Finish a game with no mistakes.'
    case 'reach_level': return v ? `Reach Level ${v}.` : 'Keep leveling up.'
    case 'total_xp': return v ? `Collect ${v} XP.` : 'Keep earning XP.'
    case 'games_in_a_row': return v ? `Play ${plural(v, 'game')} in a row.` : 'Play a few games in a row.'
    case 'all_categories': return 'Try a game from every group.'
    case 'earn_badge': return 'Keep collecting badges.'
    default: return 'Keep playing!'
  }
}

// Games per weekday, Monday first, for the sessions given (week = each day once; month = 30 days folded by weekday).
export function weekdayBars(sessions, dayOf) {
  const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] // Mon..Sun
  const counts = [0, 0, 0, 0, 0, 0, 0]
  for (const s of sessions) {
    const dow = dayOf(s.completed_at) // 0 = Sunday
    counts[(dow + 6) % 7] += 1
  }
  return LETTERS.map((day, i) => ({ day, games: counts[i] }))
}

export function paoLine({ firstName, playedToday, playedInRange, range }) {
  if (playedToday) return `Great job today, ${firstName}! Want to try one more?`
  if (playedInRange) return `Nice work this ${range}, ${firstName}! Ready for another game?`
  return `Let's play a game together, ${firstName}!`
}
