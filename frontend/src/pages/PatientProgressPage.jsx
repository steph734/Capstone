import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Award, Brain, Calendar, Clock, Coins, Eye, Flame, Gamepad2, HelpCircle, MessageSquare, Music, Shield, Sparkles, Star, Sun, Volume2, Zap, Lightbulb,
} from 'lucide-react'
import PatientSidebar from '../components/PatientSidebar'
import './PageWithSidebar.css'
import './patient/PatientProgress.css'
import { speakPao, stopPaoVoice } from '../utils/paoVoice'
import PaoPanda from '../components/PaoPanda'

// Patient "My Progress". Real data only (GET /api/patient/progress, see
// api/_lib/routes/patient-progress.js): levels, badges and skill percents are
// all decided on the server. Wording stays short, warm and positive.
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const SKILL_ICON = { intelligence: Brain, focus: Eye, resistance: MessageSquare, creativity: Sparkles, speed: Zap, memory: Lightbulb }
const SKILL_COLOR = { intelligence: '#6D4AE0', focus: '#2F6FE0', resistance: '#2E9E6B', creativity: '#E0701A', speed: '#B4570E', memory: '#234B3F' }

// Line icon for a badge tile, picked from its name; a plain medal when nothing fits.
function badgeIcon(name = '') {
  const n = name.toLowerCase()
  if (n.includes('eye')) return Eye
  if (n.includes('early') || n.includes('sun')) return Sun
  if (n.includes('listen')) return MessageSquare
  if (n.includes('memory') || n.includes('brain')) return Brain
  if (n.includes('money') || n.includes('coin')) return Coins
  if (n.includes('henyo')) return HelpCircle
  if (n.includes('rhyme') || n.includes('music')) return Music
  if (n.includes('safety') || n.includes('shield')) return Shield
  return Award
}

function whenText(daysAgo) {
  if (daysAgo <= 0) return 'Today'
  if (daysAgo === 1) return 'Yesterday'
  return `${daysAgo} days ago`
}

function PaoImg({ size }) {
  return <PaoPanda name="look-right" height={size} />
}

function Stars({ n }) {
  return (
    <span className="pp-stars" role="img" aria-label={`${n} of 3 stars`}>
      {[1, 2, 3].map((i) => <Star key={i} size={18} className={i > n ? 'off' : ''} fill={i <= n ? 'currentColor' : 'none'} aria-hidden="true" />)}
    </span>
  )
}

// This week / This month. A radio group so the arrow keys move between the two.
function RangeSwitch({ value, onChange }) {
  const refs = useRef([])
  const opts = [['week', 'This week'], ['month', 'This month']]
  const onKey = (e, i) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : (i + 1) % 2
    onChange(opts[next][0])
    refs.current[next]?.focus()
  }
  return (
    <div className="pp-switch" role="radiogroup" aria-label="Show progress for">
      {opts.map(([key, label], i) => (
        <button
          key={key} ref={(el) => { refs.current[i] = el }} type="button" role="radio"
          aria-checked={value === key} tabIndex={value === key ? 0 : -1}
          onClick={() => onChange(key)} onKeyDown={(e) => onKey(e, i)}
        >{label}</button>
      ))}
    </div>
  )
}

export default function PatientProgressPage({ user, onLogout, betaTier }) {
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [range, setRange] = useState('week')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [allBadges, setAllBadges] = useState(false)
  const readAloud = user?.read_aloud !== false

  useEffect(() => {
    let cancelled = false
    setError('')
    const params = new URLSearchParams({ range })
    if (user?.email) params.set('patientEmail', user.email)
    fetch(`/api/patient/progress?${params}`)
      .then((r) => r.json().then((b) => ({ ok: r.ok, b })))
      .then(({ ok, b }) => { if (!cancelled) (ok ? setData(b) : setError(b.error || 'Could not load progress.')) })
      .catch(() => { if (!cancelled) setError('Could not load progress.') })
    return () => { cancelled = true }
  }, [range, user?.email])
  useEffect(() => () => stopPaoVoice(), [])

  const first = data?.firstName || (user?.name || '').split(' ')[0] || 'Friend'
  const play = () => navigate('/patient/gamified-activities')
  const needed = data ? Math.max(0, data.xpMax - data.xp) : 0
  const maxDay = data ? Math.max(1, ...data.week.map((d) => d.games)) : 1
  const noWeekGames = data ? data.week.every((d) => d.games === 0) : false
  const shownBadges = data ? (allBadges ? data.badges : data.badges.slice(0, 8)) : []

  return (
    <div className="page-with-sidebar admin-page-shell pp-page">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content admin-page-content">
        <button className="mobile-menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        <div className="page-header admin-page-header">
          <div>
            <h1>My Progress</h1>
            <p>Every step counts, {first}. Look how far you have come.</p>
          </div>
          <RangeSwitch value={range} onChange={setRange} />
        </div>

        <div className="admin-content-container">
          <div className="pp">
            {error && <div className="pp-error" role="alert">{error}</div>}

            {!data && !error && (
              <div aria-busy="true" aria-label="Loading your progress" style={{ display: 'grid', gap: 20 }}>
                <div className="pp-skel" style={{ height: 190 }} /><div className="pp-skel" style={{ height: 96 }} /><div className="pp-skel" style={{ height: 300 }} />
              </div>
            )}

            {data && (
              <>
                <div className="pp-row top">
                  <section className="pp-card pp-level" aria-label="Level">
                    <div className="pp-pao-circle"><PaoImg size={106} /></div>
                    <div className="pp-level-body">
                      <div className="pp-level-top">
                        <span className="pp-chip"><Star size={15} aria-hidden="true" />Level {data.level}</span>
                        <span className="pp-xp">{data.xp} / {data.xpMax} XP</span>
                        <span className="pp-badges-count"><Shield size={16} aria-hidden="true" />{data.badgeCount} of {data.badgeTotal} badges</span>
                      </div>
                      <div className="pp-bar" role="progressbar" aria-label="XP to next level" aria-valuemin={0} aria-valuemax={data.xpMax} aria-valuenow={Math.min(data.xp, data.xpMax)} aria-valuetext={`${data.xp} of ${data.xpMax} XP`}>
                        <i style={{ width: `${Math.min(100, (data.xp / data.xpMax) * 100)}%` }} />
                      </div>
                      <h2>{data.headline}</h2>
                      <p>{needed} XP to reach Level {data.level + 1}. {data.isNew ? 'Play your first game to earn XP.' : 'Every game gets you closer.'}</p>
                    </div>
                  </section>

                  <section className="pp-card pp-streak" aria-label="Streak">
                    <div className="pp-streak-head">
                      <span className="pp-tile"><Flame size={26} aria-hidden="true" /></span>
                      <div>
                        <strong>{data.streak.current}-day streak</strong>
                        <span>Best ever: {data.streak.best} {data.streak.best === 1 ? 'day' : 'days'} in a row</span>
                      </div>
                    </div>
                    <div className="pp-dots" role="list" aria-label="This week">
                      {data.streak.days.map((on, i) => (
                        <span key={i} role="listitem" className={`pp-dot${on ? ' on' : ''}`} aria-label={`${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}: ${on ? 'played' : 'no game'}`}>{DAYS[i]}</span>
                      ))}
                    </div>
                  </section>
                </div>

                <section className="pp-card pp-stats" aria-label="Totals">
                  <div className="pp-stat"><span className="pp-tile blue"><Calendar size={24} aria-hidden="true" /></span><div><strong>{data.kpis.sessions}</strong><span>Sessions completed</span></div></div>
                  <div className="pp-stat"><span className="pp-tile"><Clock size={24} aria-hidden="true" /></span><div><strong>{data.kpis.minutes}</strong><span>Minutes played</span></div></div>
                  <div className="pp-stat"><span className="pp-tile green"><Gamepad2 size={24} aria-hidden="true" /></span><div><strong>{data.kpis.games}</strong><span>Games completed</span></div></div>
                </section>

                <div className="pp-row two">
                  <section className="pp-card" aria-labelledby="pp-skills-h">
                    <h2 id="pp-skills-h" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>My skills are growing</h2>
                    <p className="pp-sub">Every game helps a different skill grow.</p>
                    <ul className="pp-skills">
                      {data.skills.map((s) => {
                        const Icon = SKILL_ICON[s.key] || Star
                        return (
                          <li key={s.key} className="pp-skill">
                            <div className="pp-skill-top"><Icon size={18} color={SKILL_COLOR[s.key]} aria-hidden="true" />{s.label}<b>{s.percent}%</b></div>
                            <div className="pp-bar" role="progressbar" aria-label={`${s.label}: ${s.percent} percent`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.percent}>
                              <i style={{ width: `${s.percent}%`, background: SKILL_COLOR[s.key] }} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </section>

                  <section className="pp-card" aria-labelledby="pp-badges-h">
                    <div className="pp-head">
                      <h2 id="pp-badges-h">My badges</h2>
                      <span className="pp-xp">{data.badgeCount} of {data.badgeTotal}</span>
                    </div>
                    <ul className="pp-badge-grid">
                      {shownBadges.map((b) => {
                        const Icon = badgeIcon(b.name)
                        return (
                          <li key={b.code} className={`pp-badge${b.earned ? ' earned' : ''}`}>
                            <span className="pp-badge-tile"><Icon size={26} aria-hidden="true" /></span>
                            {b.name}<span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{b.earned ? ', earned' : ', not earned yet'}</span>
                          </li>
                        )
                      })}
                    </ul>
                    {data.badges.length > 8 && (
                      <div style={{ marginTop: 10, textAlign: 'right' }}>
                        <button type="button" className="pp-link" onClick={() => setAllBadges((v) => !v)} aria-expanded={allBadges}>{allBadges ? 'Show fewer badges' : 'View all badges'}</button>
                      </div>
                    )}
                    {data.nextBadge && (
                      <p className="pp-next"><Star size={18} aria-hidden="true" /><span>Next badge: {data.nextBadge.name}. {data.nextBadge.hint}</span></p>
                    )}
                  </section>
                </div>

                <div className="pp-row two">
                  <section className="pp-card" aria-labelledby="pp-games-h">
                    <h2 id="pp-games-h" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Games I played</h2>
                    {data.recent.length === 0 ? (
                      <div className="pp-empty">
                        <PaoImg size={92} />
                        <strong>No games played yet</strong>
                        <span>Let us start one together.</span>
                        <button type="button" className="pp-btn" onClick={play}>Play a game</button>
                      </div>
                    ) : (
                      <ul className="pp-games">
                        {data.recent.map((g, i) => (
                          <li key={`${g.gameId}-${i}`} className="pp-game">
                            <span className="pp-tile"><Gamepad2 size={22} aria-hidden="true" /></span>
                            <div className="pp-game-text"><strong>{g.name}</strong><span>{[g.skill, whenText(g.daysAgo)].filter(Boolean).join(', ')}</span></div>
                            <Stars n={g.stars} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="pp-card" aria-labelledby="pp-week-h">
                    <h2 id="pp-week-h" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>My week</h2>
                    <p className="pp-sub">Games I finished each day.</p>
                    {noWeekGames && <p className="pp-none">No games {range === 'month' ? 'this month' : 'this week'} yet.</p>}
                    <div className="pp-chart" role="list" aria-label="Games finished on each day of the week">
                      {data.week.map((d, i) => {
                        const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
                        return (
                          <div key={i} role="listitem" className="pp-col" aria-label={`${names[i]}: ${d.games} ${d.games === 1 ? 'game' : 'games'}`}>
                            <b>{d.games || ''}</b>
                            <i className={d.games ? 'on' : ''} style={d.games ? { height: `${Math.max(24, (d.games / maxDay) * 120)}px` } : undefined} />
                            <span aria-hidden="true">{d.day}</span>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                </div>

                <section className="pp-card pp-pao" aria-label="Pao says">
                  <span className="pp-pao-face"><PaoImg size={44} /></span>
                  <div className="pp-pao-text"><small>Pao says</small><p>{data.paoMessage}</p></div>
                  {readAloud && (
                    <button type="button" className="pp-icon-btn" onClick={() => speakPao(data.paoMessage, { rate: 0.9 })} aria-label="Read Pao's message aloud"><Volume2 size={22} aria-hidden="true" /></button>
                  )}
                  <button type="button" className="pp-btn" onClick={play}><Gamepad2 size={20} aria-hidden="true" />Play now</button>
                </section>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
