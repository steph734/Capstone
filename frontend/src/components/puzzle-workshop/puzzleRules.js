import { PUZZLE_SETS } from '../../data/puzzlePals'

// Puzzle Pals ("Workshop"): pure rules, no React. Board holes: top, under, nextTo (asked in this order).
export const ORDER = ['top', 'under', 'nextTo']
export const ROUNDS = 3
export const MISSES_FOR_HINT = 2

export const LEVEL_SHAPES = {
  easy: ['circle', 'square', 'triangle'],
  medium: ['oval', 'star', 'heart'],
  hard: ['diamond', 'pentagon', 'hexagon'],
}
export const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' }

// Shape outlines (100x100 box) copied from the art pack's shapes/*.svg, drawn here so each piece can take its own colour.
export const SHAPE_PATH = {
  circle: 'M50 6 A44 44 0 1 1 49.99 6Z',
  square: 'M22 8 H78 A14 14 0 0 1 92 22 V78 A14 14 0 0 1 78 92 H22 A14 14 0 0 1 8 78 V22 A14 14 0 0 1 22 8Z',
  triangle: 'M50 6 L94 88 H6Z',
  oval: 'M4 50 A46 32 0 1 1 96 50 A46 32 0 1 1 4 50Z',
  star: 'M50 5 L62 36 L95 38 L69 59 L78 92 L50 73 L22 92 L31 59 L5 38 L38 36Z',
  heart: 'M50 90 C10 60 6 30 28 18 C40 12 50 20 50 30 C50 20 60 12 72 18 C94 30 90 60 50 90Z',
  diamond: 'M50 4 L92 50 L50 96 L8 50Z',
  pentagon: 'M50 6 L94 38 L77 90 H23 L6 38Z',
  hexagon: 'M27 10 H73 L96 50 L73 90 H27 L4 50Z',
}

export const POS_WORD = { top: 'on top', under: 'under', nextTo: 'next to' }

// Only the pictures that exist in /games/puzzle/pieces/ (lamp is drawn as "bulb").
const ART = { lamp: 'bulb' }
const HAVE = new Set('apple ball banana bear bike bulb bus car chair cup elephant fish giraffe kite lion octopus orange teddy turtle zebra'.split(' '))
export const artName = (item) => ART[item.id] || item.id
export const pieceSrc = (item) => `/games/puzzle/pieces/${artName(item)}.png`
export const holeSrc = (shape) => `/games/puzzle/board/hole-${shape}.svg`

export const SETS = PUZZLE_SETS
  .map((s) => ({ ...s, items: s.items.filter((i) => HAVE.has(artName(i))) }))
  .filter((s) => s.items.length >= 3)

export const shapeName = (shape) => shape
export const pieceLabel = (item) => `${item.colorName} ${item.shape}`
export const itemName = (item) => item.names?.en || item.id

const shuffle = (arr, rng = Math.random) => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

// One round: 3 pictures (a different colour each) with 3 different shapes of the level. 'surprise' mixes sets/levels.
export function buildRound(setId = 'animals', levelId = 'easy', rng = Math.random) {
  const level = LEVEL_SHAPES[levelId] ? levelId : shuffle(Object.keys(LEVEL_SHAPES), rng)[0]
  const set = SETS.find((s) => s.id === setId)
  const pool = set ? set.items : SETS.flatMap((s) => s.items)
  const picked = []
  for (const item of shuffle(pool, rng)) {
    if (!picked.some((p) => p.colorName === item.colorName)) picked.push(item)
    if (picked.length === 3) break
  }
  const shapes = shuffle(LEVEL_SHAPES[level], rng)
  const [top, under, nextTo] = picked.map((item, i) => ({ ...item, shape: shapes[i] }))
  return { level, board: { top, under, nextTo }, tray: shuffle([top, under, nextTo], rng) }
}

// A piece is right only when it is the one being asked for AND it is dropped in the asked hole.
export function judge(round, stepIndex, itemId, holeKey) {
  const key = ORDER[stepIndex]
  return round.board[key].id === itemId && holeKey === key ? 'right' : 'wrong'
}

// The line Pao says for the current step; refKey is the piece it is placed relative to.
export function refOf(stepKey) { return stepKey === 'under' ? 'top' : stepKey === 'nextTo' ? 'under' : null }

export function promptText(round, stepKey) {
  const item = round.board[stepKey]
  const ref = refOf(stepKey)
  const who = `${item.colorName} ${itemName(item)}`
  if (!ref) return `The ${who} goes ${POS_WORD[stepKey]}.`
  return `The ${who} goes ${POS_WORD[stepKey]} the ${round.board[ref].colorName} ${itemName(round.board[ref])}.`
}

export function hintText(round, stepKey) {
  const item = round.board[stepKey]
  return `Look over here! The ${item.colorName} ${item.shape} fits ${POS_WORD[stepKey]}.`
}
