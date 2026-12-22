// "Assigned Exercises" (patient): every game a therapist assigned to this patient, for the therapy session or for home practice,
// in one list. It reads the two places a therapist's choices are already stored (today's `session_game_plans` and the active
// `home_practice_plans`) plus the finished plays in `game_sessions`, so the therapist page and this page always show the same
// thing and the rules that lock or unlock a game stay in ONE place (gamePlans.js / homePractice.js).
// All days and times are Asia/Manila.
import { SessionGamePlan } from './models/sessionGamePlan.js'
import { HomePracticePlan } from './models/homePracticePlan.js'
import { HOME_PLAYS_PER_GAME } from './homeSetConfig.js'
import { defaultMinutes, gameDifficulty, manilaDayKey, manilaDayStart, planRemaining, refreshPlan } from './gamePlans.js'
import { homeSecondsToday, homeWindow, playPercent, weekday } from './homePractice.js'

const OFFSET = 8 * 3600 * 1000
const toMin = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0) }
const minuteOfDay = (d) => { const x = new Date(new Date(d).getTime() + OFFSET); return x.getUTCHours() * 60 + x.getUTCMinutes() }
const fmt12 = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const fullName = (e) => [e?.first_name, e?.last_name].filter(Boolean).join(' ').trim() || e?.name || 'Your therapist'

// When does home play next open? "Opens 4:00 PM" today, or "Opens Monday 4:00 PM".
function nextHomeOpening(plan, now) {
  const dayOpen = (offset) => plan.days.includes(weekday(new Date(now.getTime() + offset * 86400000)))
  const t = fmt12(plan.daily_start)
  if (dayOpen(0) && minuteOfDay(now) < toMin(plan.daily_start) && now >= plan.starts_at) return `Opens ${t}`
  for (let i = 1; i <= 7; i += 1) {
    const at = new Date(now.getTime() + i * 86400000)
    if (dayOpen(i) && at <= plan.ends_at) return `Opens ${i === 1 ? 'tomorrow' : DAYS[weekday(at)]} ${t}`
  }
  return 'Home practice is over'
}

export async function assignedExercisesFor(db, patient, now = new Date()) {
  const todayKey = manilaDayKey(now)
  const [rawPlans, homePlan] = await Promise.all([
    SessionGamePlan.find({ patient_id: patient._id, plan_date: { $gte: manilaDayStart(todayKey) }, status: { $ne: 'cancelled' } }).sort({ plan_date: 1 }),
    HomePracticePlan.findOne({ patient_id: patient._id, status: 'active', ends_at: { $gt: now } }).sort({ created_at: -1 }),
  ])
  const plans = []
  for (const p of rawPlans) plans.push(await refreshPlan(p))
  const plan = plans.find((p) => manilaDayKey(p.plan_date) === todayKey) || null

  const gameIds = new Map()
  const note = (id) => { const k = String(id); if (!gameIds.has(k)) gameIds.set(k, id) }
  plans.forEach((p) => p.games.forEach((g) => note(g.game_id)))
  homePlan?.games.forEach((g) => note(g.game_id))
  const ids = [...gameIds.values()]
  if (!ids.length) return { banner: null, games: [], home: null, counts: { all: 0, session: 0, home: 0 } }

  const [docs, plays, staff] = await Promise.all([
    db.collection('games').find({ _id: { $in: ids } }).toArray(),
    db.collection('game_sessions').find({ patient_id: patient._id, game_id: { $in: ids }, status: { $in: ['completed', 'in_progress'] } })
      .project({ game_id: 1, context: 1, home_plan_id: 1, status: 1, started_at: 1, completed_at: 1, result: 1 }).sort({ started_at: 1 }).toArray(),
    db.collection('employees').find({ _id: { $in: [...plans.map((p) => p.employee_id), homePlan?.therapist_id].filter(Boolean) } }).project({ first_name: 1, last_name: 1, name: 1 }).toArray(),
  ])
  const byGame = new Map(docs.map((d) => [String(d._id), d]))
  const nameOf = new Map(staff.map((e) => [String(e._id), fullName(e)]))
  const homeUsed = homePlan ? await homeSecondsToday(db, patient._id, homePlan._id, now) : 0
  const homeOpen = homePlan ? homeWindow(homePlan, homeUsed, now) : null
  const todayStart = manilaDayStart(todayKey)

  const games = []
  for (const [key, gid] of gameIds) {
    const d = byGame.get(key)
    if (!d) continue
    const inSession = plan?.games.find((g) => String(g.game_id) === key) || plans.flatMap((p) => p.games).find((g) => String(g.game_id) === key)
    const sessionPlan = plan?.games.some((g) => String(g.game_id) === key) ? plan : plans.find((p) => p.games.some((g) => String(g.game_id) === key))
    const inHome = homePlan?.games.some((g) => String(g.game_id) === key)
    const mine = plays.filter((p) => String(p.game_id) === key)
    // Finished plays for this assignment (today's session plays and plays under the active home plan), at most 3.
    const done = mine.filter((p) => p.status === 'completed' && (p.context === 'home' ? homePlan && String(p.home_plan_id) === String(homePlan._id) : sessionPlan && p.started_at >= todayStart))
      .slice(0, HOME_PLAYS_PER_GAME)
    const playing = mine.some((p) => p.status === 'in_progress' && now - p.started_at < 30 * 60000) || inSession?.status === 'in_progress'

    // What can the patient do with it right now?
    let state = 'locked'; let note2 = ''; let button = 'Locked'; let canPlay = false; let opensAt = null
    const sessionOpen = sessionPlan && sessionPlan === plan && sessionPlan.status === 'active' && planRemaining(sessionPlan, now.getTime()) > 0
    if (done.length >= HOME_PLAYS_PER_GAME) { state = 'completed'; button = 'Done'; note2 = 'All 3 plays finished' }
    else if (sessionOpen) { state = playing ? 'playing' : 'ready'; button = 'Play now'; canPlay = true; note2 = 'Open for the session' }
    else if (inHome && homeOpen?.open) { state = playing ? 'playing' : 'ready'; button = 'Play now'; canPlay = true; note2 = 'Open at home' }
    else if (sessionPlan === plan && plan?.status === 'paused' && inSession) { note2 = 'Paused by your therapist'; button = 'Paused' }
    else if (sessionPlan === plan && plan?.status === 'scheduled') {
      note2 = plan.start_manually ? 'Opens when your therapist starts play time' : `Opens at ${fmt12(`${String(minuteOfDay(plan.play_start) / 60 | 0).padStart(2, '0')}:${String(minuteOfDay(plan.play_start) % 60).padStart(2, '0')}`)}`
      button = 'Locked'
    } else if (inHome) {
      state = 'home_ready'; note2 = `Ready at home from ${fmt12(homePlan.daily_start)}`; button = homeOpen?.reason === 'home_limit' ? 'Limit reached' : nextHomeOpening(homePlan, now); opensAt = button
    } else { note2 = 'This session has ended'; button = 'Locked' }
    if (playing && state === 'locked') state = 'playing'

    const therapistName = nameOf.get(String(sessionPlan ? sessionPlan.employee_id : homePlan?.therapist_id)) || 'Your therapist'
    games.push({
      id: key, name: d.name, area: d.therapy_type || null, difficulty: gameDifficulty(d), minutes: defaultMinutes(d), gameType: d.game_type || null,
      scope: inSession && inHome ? 'both' : inHome ? 'home' : 'session', therapistName,
      state, note: note2, button, canPlay, opensAt,
      plays: Array.from({ length: HOME_PLAYS_PER_GAME }, (_, i) => {
        const p = done[i]
        return p ? { n: i + 1, percent: playPercent(p.result), where: p.context === 'home' ? 'home' : 'session' } : { n: i + 1, percent: null, where: null }
      }),
      playsUsed: done.length,
    })
  }
  const order = { playing: 0, ready: 1, home_ready: 2, locked: 3, completed: 4 }
  games.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name))

  const first = plans.find((p) => manilaDayKey(p.plan_date) === todayKey)
  const hhmm = (d) => `${String(Math.floor(minuteOfDay(d) / 60)).padStart(2, '0')}:${String(minuteOfDay(d) % 60).padStart(2, '0')}`
  return {
    now: now.toISOString(),
    banner: first ? {
      status: first.status, playStart: first.play_start.toISOString(), playEnd: first.play_end.toISOString(), startManually: first.start_manually,
      startText: fmt12(hhmm(first.play_start)), endText: fmt12(hhmm(first.play_end)), remainingSeconds: planRemaining(first, now.getTime()),
      therapistName: nameOf.get(String(first.employee_id)) || 'Your therapist', gamesCount: first.games.length,
      homeFrom: homePlan ? fmt12(homePlan.daily_start) : null,
    } : null,
    games,
    home: homePlan ? {
      days: homePlan.days, minutesPerDay: homePlan.daily_limit_minutes, from: fmt12(homePlan.daily_start), to: fmt12(homePlan.daily_end),
      until: homePlan.ends_at.toISOString(), goalPerWeek: homePlan.goal_per_game_per_week, therapistName: nameOf.get(String(homePlan.therapist_id)) || 'Your therapist',
    } : null,
    counts: { all: games.length, session: games.filter((g) => g.scope !== 'home').length, home: games.filter((g) => g.scope !== 'session').length },
  }
}
