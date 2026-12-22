import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Lock, Play, ShieldCheck } from 'lucide-react'
import PatientSidebar from '../components/PatientSidebar'
import NotificationBell from '../components/NotificationBell'
import { authFetch } from '../utils/session'
import './PageWithSidebar.css'
import '../pages/admin/AdminPages.css'
import './PatientAssignedExercises.css'

const TILES = ['#f6b93b', '#5bbd8c', '#e8845a', '#5b8def', '#a07be0', '#e0709a']
const tileOf = (name) => TILES[[...String(name || '')].reduce((h, c) => (h + c.charCodeAt(0)) % TILES.length, 0)]
const AREA = { cognitive: 'Cognitive', speech: 'Speech', physical: 'Physical', occupational: 'Occupational' }
const TABS = [['all', 'All exercises'], ['session', 'Therapy session'], ['home', 'Home practice']]
const DAYS = [['M', 1], ['T', 2], ['W', 3], ['T', 4], ['F', 5], ['S', 6], ['S', 0]]
const STATE = { locked: ['Locked', 'lock'], home_ready: ['Ready at home', 'home'], ready: ['Ready to play', 'ready'], playing: ['Playing now', 'live'], completed: ['Completed', 'done'] }

const until = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })
function countdown(b, nowMs) {
  if (b.status === 'paused') return 'Paused'
  if (b.status === 'ended') return 'Play time is over'
  if (b.status === 'active') { const m = Math.max(1, Math.ceil(b.remainingSeconds / 60)); return `${m} min left` }
  if (b.startManually) return 'Starts when your therapist presses start'
  const mins = Math.max(0, Math.round((new Date(b.playStart).getTime() - nowMs) / 60000))
  if (mins < 1) return 'Starting now'
  return `Starts in ${mins >= 60 ? `${Math.floor(mins / 60)} hr ${mins % 60 ? `${mins % 60} min` : ''}`.trim() : `${mins} min`}`
}

function GameCard({ g, onPlay }) {
  const [label, tone] = STATE[g.state] || STATE.locked
  const notice = g.state === 'locked' || g.state === 'home_ready'
  return (
    <article className="ae-card">
      <header>
        <span className="ae-tile" style={{ background: tileOf(g.name) }} aria-hidden="true">{g.name.charAt(0).toUpperCase()}</span>
        <div>
          <h3>{g.name}</h3>
          <p>{AREA[g.area] || 'Activity'} · about {g.minutes} min · from {g.therapistName.split(' ')[0]}</p>
          <span className="ae-chips">
            {g.scope !== 'home' && <span className="ae-chip s">Session</span>}
            {g.scope !== 'session' && <span className="ae-chip h">Home</span>}
          </span>
        </div>
      </header>
      <p className={`ae-status ${tone}`}>
        {notice ? <Lock size={14} aria-hidden="true" /> : g.state === 'completed' ? <ShieldCheck size={14} aria-hidden="true" /> : <Clock size={14} aria-hidden="true" />}
        <span><b>{label}</b>{g.note ? ` · ${g.note}` : ''}</span>
      </p>
      <div className="ae-plays" aria-label="Plays">
        {g.plays.map((p) => (
          <div key={p.n} className={p.where ? 'done' : ''}><small>PLAY {p.n}</small><b>{p.where ? (p.percent != null ? `${p.percent}%` : 'Done') : '—'}</b></div>
        ))}
      </div>
      <div className="ae-used"><span>Plays used</span><b>{g.playsUsed} of 3</b></div>
      <button type="button" className={`ae-btn${g.canPlay ? ' go' : ''}`} disabled={!g.canPlay} onClick={onPlay}>
        {g.canPlay ? <Play size={16} aria-hidden="true" /> : null}{g.button}
      </button>
    </article>
  )
}

export default function PatientAssignedExercisesPage({ user, onLogout, betaTier }) {
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('all')
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(() => authFetch('/api/patient/assigned-exercises').then((d) => { setData(d); setError('') }).catch((e) => setError(e.message || 'Could not load your exercises.')), [])
  useEffect(() => {
    load()
    // A new assignment, a started play time or a finished game shows up without a refresh.
    const id = setInterval(() => { setNow(Date.now()); if (!document.hidden) load() }, 20000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => { clearInterval(id); window.removeEventListener('focus', onFocus) }
  }, [load])

  const shown = useMemo(() => (data?.games || []).filter((g) => tab === 'all' || (tab === 'session' ? g.scope !== 'home' : g.scope !== 'session')), [data, tab])
  const b = data?.banner
  const h = data?.home
  const first = (data?.patientName || user?.name || '').split(' ')[0]
  const therapist = b?.therapistName || h?.therapistName || 'Your therapist'

  return (
    <div className="page-with-sidebar admin-page-shell ae-shell">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content admin-page-content">
        <button className="mobile-menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        <div className="page-header admin-page-header">
          <div>
            <h1>Assigned Exercises</h1>
            <p>Every game your therapist picked for you, in one place</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <NotificationBell email={user?.email} />
            <div className="admin-header-badge"><img src={user?.avatar || '/therapy-pro-logo.png'} alt="" /><span>{user?.name || first || 'Patient'}</span></div>
          </div>
        </div>

        <div className="admin-content-container ae-wrap">
          {error && <p className="ae-error" role="alert">{error} <button type="button" onClick={load}>Retry</button></p>}
          {!data && !error && <div className="ae-skel" aria-busy="true" aria-label="Loading your exercises"><span /><span /><span /></div>}

          {data && b && (
            <section className="ae-banner">
              <img src="/pao/svg/pao-great.svg" alt="" width="64" height="64" />
              <div>
                <h2>Today&apos;s play time is {b.startText} to {b.endText}</h2>
                <p>Your therapist, {therapist}, picked {b.gamesCount} game{b.gamesCount === 1 ? '' : 's'} for today. They unlock when play time starts{b.homeFrom ? `, then stay open at home after ${b.homeFrom}` : ''}.</p>
              </div>
              <span className={`ae-count ${b.status}`}>{countdown(b, now)}</span>
            </section>
          )}

          {data && data.games.length === 0 && (
            <section className="ae-empty">
              <img src="/pao/svg/pao-great.svg" alt="" width="110" height="110" />
              <h2>No exercises yet</h2>
              <p>Your therapist will assign games after your session.</p>
            </section>
          )}

          {data && data.games.length > 0 && (
            <>
              <div className="ae-tabs" role="tablist">
                {TABS.map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label} <span>{data.counts[id]}</span></button>
                ))}
              </div>
              {shown.length === 0 ? <p className="ae-none">Nothing here yet.</p> : (
                <div className="ae-grid">{shown.map((g) => <GameCard key={g.id} g={g} onPlay={() => navigate('/patient/gamified-activities')} />)}</div>
              )}
            </>
          )}

          {data && h && (
            <section className="ae-home">
              <span className="ae-home-ico" aria-hidden="true"><Clock size={20} /></span>
              <div>
                <h3>Home practice schedule</h3>
                <p>Set by {h.therapistName} · {h.minutesPerDay} min a day · {h.from} to {h.to} · until {until(h.until)}{h.goalPerWeek ? ` · goal ${h.goalPerWeek} plays a week` : ''}</p>
              </div>
              <div className="ae-days" aria-label="Practice days">{DAYS.map(([l, d], i) => <span key={i} className={h.days.includes(d) ? 'on' : ''}>{l}</span>)}</div>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}
