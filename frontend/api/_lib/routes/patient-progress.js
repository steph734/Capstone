// GET /api/patient/progress?patientEmail=&activitySessionId=&range=week|month
// -> everything the patient's "My Progress" page needs, aggregated here so
// the browser never computes stats itself. Real data only: game_sessions,
// patient_badges, pao_profiles, activity_sessions. Patients only ever see
// their own data — identity comes from resolveRequestPatient, the same
// trust rule every other Pao route uses, never a client-supplied id.
import { getMongo, getDb } from '../mongo.js'
import { resolveRequestPatient } from '../resolveRequestPatient.js'
import { SKILL_LABEL, skillKeysOf, skillPercents, badgeHint, weekdayBars, paoLine } from '../patientProgress.js'

const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000 // Asia/Manila is UTC+8, no DST

function manilaDayKey(d) {
  return new Date(new Date(d).getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10)
}
function manilaMidnightUtc(daysAgo) {
  const now = new Date(Date.now() + MANILA_OFFSET_MS)
  now.setUTCHours(0, 0, 0, 0)
  now.setUTCDate(now.getUTCDate() - daysAgo)
  return new Date(now.getTime() - MANILA_OFFSET_MS)
}
function manilaDow(d) {
  return new Date(new Date(d).getTime() + MANILA_OFFSET_MS).getUTCDay()
}
function xpToNext(level) {
  return 100 + (Math.max(1, level) - 1) * 50
}
function starsFor(correct, attempts) {
  if (!attempts) return 1
  const acc = correct / attempts
  if (acc >= 0.95) return 3
  if (acc >= 0.85) return 2
  return 1
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const patientEmail = String(req.query.patientEmail || '').trim()
  const activitySessionId = String(req.query.activitySessionId || '').trim() || null
  const range = req.query.range === 'month' ? 'month' : 'week'

  try {
    await getMongo()
    const resolved = await resolveRequestPatient({ activitySessionId, patientEmail })
    if (resolved.error) return res.status(resolved.error.status).json({ error: resolved.error.message })
    const patientId = resolved.patientId
    const db = await getDb()

    const days = range === 'month' ? 30 : 7
    const rangeStart = manilaMidnightUtc(days - 1)
    const prevStart = manilaMidnightUtc(days * 2 - 1)
    const weekChartStart = manilaMidnightUtc(6) // "My week" is always the last 7 days, regardless of range

    const [patient, profile, earnedBadges, allBadges, completedInRange, completedPrev, completedForWeek, completedRecentLookback, sessionsInRange, games] = await Promise.all([
      db.collection('patients').findOne({ _id: patientId }, { projection: { first_name: 1, last_name: 1 } }),
      db.collection('pao_profiles').findOne({ patient_id: patientId }),
      db.collection('patient_badges').find({ patient_id: patientId }).toArray(),
      db.collection('badges').find({ is_active: true, status: { $in: ['active', null] } }).sort({ sort_order: 1, name: 1 }).toArray(),
      db.collection('game_sessions').find({ patient_id: patientId, status: 'completed', completed_at: { $gte: rangeStart } }).toArray(),
      db.collection('game_sessions').find({ patient_id: patientId, status: 'completed', completed_at: { $gte: prevStart, $lt: rangeStart } }).toArray(),
      db.collection('game_sessions').find({ patient_id: patientId, status: 'completed', completed_at: { $gte: weekChartStart } }).toArray(),
      db.collection('game_sessions').find({ patient_id: patientId, status: 'completed', completed_at: { $gte: manilaMidnightUtc(89) } }).sort({ completed_at: -1 }).toArray(),
      db.collection('activity_sessions').find({ patient_id: patientId, started_at: { $gte: rangeStart } }).toArray(),
      db.collection('games').find({}, { projection: { name: 1, therapy_type: 1, game_type: 1, stat_gains: 1 } }).toArray(),
    ])

    const gameById = new Map(games.map((g) => [String(g._id), g]))
    const name = [patient?.first_name, patient?.last_name].filter(Boolean).join(' ') || 'Friend'

    // ── Level / XP / badges ──────────────────────────────────────────────
    const level = profile?.level || 1
    const xp = profile?.xp || 0
    const xpMax = xpToNext(level)
    const earnedCodes = new Set(earnedBadges.map((b) => b.badge_code))

    // ── KPIs (this range vs the one before it) ───────────────────────────
    const minutes = Math.round(completedInRange.reduce((sum, s) => sum + (s.result?.duration_seconds || 0), 0) / 60)
    const kpis = { sessions: sessionsInRange.length, minutes, games: completedInRange.length }
    const moreThanBefore = completedInRange.length - completedPrev.length

    // ── Therapy types practiced in range ─────────────────────────────────
    const typeSet = new Set()
    for (const s of completedInRange) {
      const t = gameById.get(String(s.game_id))?.therapy_type
      if (t) typeSet.add(t.charAt(0).toUpperCase() + t.slice(1))
    }

    // ── Skills: average score (0-100) of the games finished in this range
    //    for each skill. 0 when none were played, never a made-up number. ──
    const skills = skillPercents(completedInRange, gameById)

    // ── Badges: every badge (the page shows the first 8), the first unearned one as "next".
    //    Earning is decided on the server when a game ends (game-sessions-complete). ──
    const badgeAll = allBadges.map((b) => ({
      code: b.code, name: b.name,
      earned: earnedCodes.has(b.code),
      hint: badgeHint(b, gameById.get(String(b.criteria?.game_id))?.name),
    }))
    const badges = badgeAll // the page shows the first 8 and expands to all on "View all badges"
    const nextUnearned = badgeAll.find((b) => !b.earned)
    const nextBadge = nextUnearned ? { name: nextUnearned.name, hint: nextUnearned.hint } : null

    // ── Games I played: latest first, inside the chosen range ────────────
    const todayKey = manilaDayKey(new Date())
    const dayNumber = (k) => Math.floor(Date.parse(`${k}T00:00:00Z`) / 86400000)
    const recent = [...completedInRange]
      .sort((x, y) => new Date(y.completed_at) - new Date(x.completed_at))
      .slice(0, 4)
      .map((s) => {
        const g = gameById.get(String(s.game_id))
        const stars = s.result?.stars ?? starsFor(s.result?.correct ?? 0, s.result?.attempts ?? 0)
        const skillKey = skillKeysOf(g)[0]
        return {
          gameId: String(s.game_id),
          name: g?.name || 'Game',
          skill: SKILL_LABEL[skillKey] || (g?.therapy_type ? g.therapy_type.charAt(0).toUpperCase() + g.therapy_type.slice(1) : ''),
          playedAt: s.completed_at,
          daysAgo: Math.max(0, dayNumber(todayKey) - dayNumber(manilaDayKey(s.completed_at))),
          stars: Math.max(1, Math.min(3, stars)),
        }
      })

    // ── "My week": games per weekday (Mon..Sun) inside the chosen range ──
    const week = weekdayBars(completedInRange, manilaDow)

    // ── Streak: consecutive days with at least one completed game ───────
    const playedDayKeys = new Set(completedRecentLookback.map((s) => manilaDayKey(s.completed_at)))
    let current = 0
    for (let i = 0; i < 90; i++) {
      const key = manilaDayKey(manilaMidnightUtc(i))
      if (playedDayKeys.has(key)) current += 1
      else if (i === 0) continue // today not played yet still counts yesterday's streak
      else break
    }
    let best = 0, run = 0
    for (let i = 89; i >= 0; i--) {
      const key = manilaDayKey(manilaMidnightUtc(i))
      if (playedDayKeys.has(key)) { run += 1; best = Math.max(best, run) } else run = 0
    }
    // This calendar week, Sunday first, so the S M T W T F S letters are true. Days still to come stay empty.
    const todayDow = manilaDow(new Date())
    const days7 = Array.from({ length: 7 }, (_, i) => i <= todayDow && playedDayKeys.has(manilaDayKey(manilaMidnightUtc(todayDow - i))))

    const firstName = (patient?.first_name || '').trim() || 'Friend'
    const isNew = completedRecentLookback.length === 0 && xp === 0
    const playedToday = completedRecentLookback.some((s) => manilaDayKey(s.completed_at) === todayKey)
    const paoMessage = paoLine({ firstName, playedToday, playedInRange: completedInRange.length > 0, range })

    return res.status(200).json({
      name, firstName, isNew,
      level, xp, xpMax,
      badgeCount: earnedCodes.size,
      badgeTotal: allBadges.length,
      headline: isNew ? 'Your journey starts here' : 'Great job, keep going!',
      streak: { current, best, days: days7 },
      kpis,
      moreThanBefore,
      types: [...typeSet],
      skills,
      badges,
      nextBadge,
      recent,
      week,
      paoMessage,
      range,
    })
  } catch (err) {
    console.error('patient/progress error:', err)
    return res.status(500).json({ error: err.message || 'Could not load progress.' })
  }
}
