import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bell, BellOff, Calendar, Check, ChevronDown, Clock, GripVertical, Hand, Info, Pause, Play, Plus, Search, Send, Square, Timer, WifiOff, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { House } from 'lucide-react'
import PlaytimeMonitor from './PlaytimeMonitor'
import HomeSettingsForm from './HomeSettingsForm'
import { defaultHome, homeBody, homeFromPlan, homeSummary } from './homeSettings'
import useLiveMonitor, { chime, mmss, secondsLeft } from './useLiveMonitor'
import { authFetch } from '../../../utils/session'
import './assign-games.css'
import './home-practice.css'

const pad = (n) => String(n).padStart(2, '0')
const toMin = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0) }
const toHHMM = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`
const fmt12 = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return `${h % 12 || 12}:${pad(m || 0)} ${h >= 12 ? 'PM' : 'AM'}` }
const manilaInstant = (day, hhmm) => new Date(`${day}T${hhmm}:00+08:00`)
const manilaHHMM = (iso) => { const d = new Date(new Date(iso).getTime() + 8 * 3600 * 1000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` }
const initials = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?'
const COLORS = [['#d9efe7', '#159a72'], ['#e7e3fb', '#6d5bd0'], ['#d8ecfb', '#0284c7'], ['#fbeacb', '#d97706'], ['#fbdce8', '#db2777']]
const colorOf = (n) => COLORS[[...String(n || '')].reduce((h, c) => (h + c.charCodeAt(0)) % COLORS.length, 0)]
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1)
const TYPE_LABEL = { cognitive: 'Cognitive', speech: 'Speech & Language', physical: 'Physical', occupational: 'Occupational' }
const SORTS = [['shortest', 'Shortest first'], ['longest', 'Longest first'], ['name', 'Name A–Z'], ['difficulty', 'Difficulty']]
const QUICK = [15, 20, 30, 40]

function Toggle({ on, onChange, label, disabled }) {
  return (
    <label className={`ag-toggle${disabled ? ' off' : ''}`}>
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on} disabled={disabled} className={on ? 'on' : ''} onClick={() => onChange(!on)}><i /></button>
    </label>
  )
}

export default function AssignGamesPlanner({ onToast, onAssigned }) {
  const [day, setDay] = useState('')
  const [sessions, setSessions] = useState(null)
  const [error, setError] = useState('')
  const [selId, setSelId] = useState(null)

  // Play window + options
  const [start, setStart] = useState('10:10')
  const [end, setEnd] = useState('10:50')
  const [custom, setCustom] = useState(false)
  const [manual, setManual] = useState(false)
  const [warn, setWarn] = useState(true)
  const [finish, setFinish] = useState(true)

  // Games
  const [catalog, setCatalog] = useState([])
  const [defaultTypes, setDefaultTypes] = useState([])
  const [q, setQ] = useState('')
  const [diff, setDiff] = useState('all')
  const [type, setType] = useState('')
  const [sort, setSort] = useState('shortest')
  const [plan, setPlan] = useState([]) // [{ gameId, name, difficulty, minutes }]

  // Saved plan (live status)
  const [saved, setSaved] = useState(null)
  const [busy, setBusy] = useState(false)
  const dragFrom = useRef(null)

  const sel = sessions?.find((s) => s.id === selId) || null

  // Home practice: where the patient may play after the session.
  const navigate = useNavigate()
  const [homeOn, setHomeOn] = useState(true)
  const [home, setHome] = useState(null)
  const [homePlan, setHomePlan] = useState(null) // the patient's saved home plan, if any
  const [nextSession, setNextSession] = useState(null)

  // Live monitor: polled every 5 s; the plan form only shows while there is no plan (or while editing one).
  const live = useLiveMonitor(true)
  const [editing, setEditing] = useState(false)
  const [muted, setMuted] = useState(() => { try { return localStorage.getItem('assignGames:muted') === '1' } catch { return false } })
  const [undo, setUndo] = useState(null)
  const seenAlerts = useRef(null)
  const lv = sel ? live.plans.get(sel.patientId) : null
  const showMonitor = Boolean(lv) && !editing
  const toast = (msg, action) => { if (action) { setUndo({ msg, action }); setTimeout(() => setUndo(null), 9000) } else onToast?.(msg) }
  useEffect(() => { setEditing(false) }, [selId])
  useEffect(() => {
    // A soft chime for each NEW alert (never for the ones already there when the page opened).
    const keys = [...live.plans.values()].flatMap((p) => p.alerts.map((a) => `${p.planId}:${a.key}`))
    if (seenAlerts.current === null) { seenAlerts.current = new Set(keys); return }
    const fresh = keys.filter((k) => !seenAlerts.current.has(k))
    fresh.forEach((k) => seenAlerts.current.add(k))
    if (fresh.length && !muted) chime()
  }, [live.plans, muted])
  const toggleMute = () => setMuted((m) => { const n = !m; try { localStorage.setItem('assignGames:muted', n ? '1' : '0') } catch { /* private mode */ } return n })

  const load = useCallback(async () => {
    try {
      const d = await authFetch('/api/therapist/today')
      setDay(d.today); setSessions(d.sessions); setError('')
      setSelId((cur) => cur || d.sessions.find((s) => !s.plan)?.id || d.sessions[0]?.id || null)
    } catch (e) { setError(e.message || 'Could not load today’s sessions.') }
  }, [])
  useEffect(() => { load() }, [load])

  // Selecting a session: default window = 10 min after the session starts, length = session length − 20.
  useEffect(() => {
    if (!sel) return
    setPlan([]); setSaved(null); setQ(''); setDiff('all'); setType(''); setCustom(false)
    const s = toMin(sel.start) + 10
    const len = Math.max(15, toMin(sel.end) - toMin(sel.start) - 20)
    setStart(toHHMM(s)); setEnd(toHHMM(Math.min(toMin(sel.end), s + len)))
    let alive = true
    setHomePlan(null); setNextSession(null); setHome(defaultHome(day, null)); setHomeOn(true)
    Promise.all([
      authFetch('/api/game-plans', { query: { patientId: sel.patientId } }).catch(() => ({ plan: null })),
      authFetch(`/api/patients/${sel.patientId}/home-practice`, { query: { appointmentId: sel.id } }).catch(() => null),
    ]).then(([d, hp]) => {
      if (!alive) return
      const next = hp?.nextSession || null
      const existing = hp?.plan || null
      setNextSession(next); setHomePlan(existing)
      setHome(existing ? homeFromPlan(existing) : defaultHome(day, next))
      const homeIds = new Set((existing?.games || []).map((g) => g.id))
      if (!d.plan) {
        // Games a finished home set queued for this session come pre-selected; the therapist still confirms the play time.
        if (sel.queued?.length) setPlan(sel.queued.map((g) => ({ gameId: g.id, name: g.name, difficulty: g.difficulty, minutes: g.minutes, atHome: true })))
        return
      }
      setSaved(d.plan)
      setPlan(d.plan.games.map((g) => ({ gameId: g.gameId, name: g.name, difficulty: g.difficulty, minutes: g.minutes, atHome: existing ? homeIds.has(g.gameId) : true })))
      setStart(manilaHHMM(d.plan.playStart)); setEnd(manilaHHMM(d.plan.playEnd))
      setManual(d.plan.startManually); setWarn(d.plan.warnBeforeMinutes > 0); setFinish(d.plan.allowFinishCurrent)
    })
    return () => { alive = false }
  }, [selId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Games list (defaults to the patient's therapy types).
  useEffect(() => {
    if (!sel) return undefined
    let alive = true
    // Fetched once per patient and type; difficulty, search and sort are applied instantly in the browser (no waiting).
    authFetch('/api/therapist/games', { query: { patientId: sel.patientId, ...(type ? { type } : {}) } })
      .then((d) => { if (alive) { setCatalog(d.games); setDefaultTypes(d.defaultTypes) } }).catch((e) => onToast?.(e.message))
    return () => { alive = false }
  }, [selId, type]) // eslint-disable-line react-hooks/exhaustive-deps

  const shownGames = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const rank = { easy: 0, medium: 1, hard: 2 }
    const cmp = {
      shortest: (a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name),
      longest: (a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name),
      difficulty: (a, b) => rank[a.difficulty] - rank[b.difficulty] || a.name.localeCompare(b.name),
    }[sort]
    return catalog
      .filter((g) => (diff === 'all' || g.difficulty === diff) && (!needle || `${g.name} ${g.description}`.toLowerCase().includes(needle)))
      .sort(cmp)
  }, [catalog, diff, q, sort])

  // Live status of a saved plan.
  useEffect(() => {
    if (!sel || !saved || saved.status === 'ended' || saved.status === 'cancelled') return undefined
    const t = setInterval(() => {
      authFetch('/api/game-plans', { query: { patientId: sel.patientId } }).then((d) => setSaved(d.plan)).catch(() => {})
    }, 15000)
    return () => clearInterval(t)
  }, [selId, saved?.id, saved?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const windowMin = Math.max(0, toMin(end) - toMin(start))
  const used = plan.reduce((s, g) => s + g.minutes, 0)
  const free = windowMin - used
  const sessionLen = sel ? toMin(sel.end) - toMin(sel.start) : 0
  const warmup = Math.max(0, sessionLen - windowMin)
  const first = sel ? sel.patientName.split(' ')[0] : ''
  const active = saved && (saved.status === 'active' || saved.status === 'paused' || saved.status === 'scheduled')
  const typeOptions = useMemo(() => ['cognitive', 'speech', 'physical', 'occupational'], [])
  const typeValue = type || (defaultTypes.length === 1 ? defaultTypes[0] : defaultTypes.length ? 'mine' : 'all')

  const quick = (m) => { setCustom(false); setEnd(toHHMM(Math.min(toMin(sel.end), toMin(start) + m))) }
  const add = (g) => setPlan((p) => [...p, { gameId: g.id, name: g.name, difficulty: g.difficulty, minutes: g.minutes, atHome: true }])
  const setAtHome = (id, v) => setPlan((p) => p.map((g) => (g.gameId === id ? { ...g, atHome: v } : g)))
  const homeGames = plan.filter((g) => g.atHome !== false)
  const remove = (id) => setPlan((p) => p.filter((g) => g.gameId !== id))
  const setMin = (id, v) => setPlan((p) => p.map((g) => (g.gameId === id ? { ...g, minutes: Math.min(60, Math.max(1, Math.round(Number(v)) || 1)) } : g)))
  const drop = (to) => {
    const from = dragFrom.current
    dragFrom.current = null
    if (from == null || from === to) return
    setPlan((p) => { const n = [...p]; const [m] = n.splice(from, 1); n.splice(to, 0, m); return n })
  }

  const body = () => ({
    patientId: sel.patientId, appointmentId: sel.id,
    games: plan.map((g) => ({ gameId: g.gameId, minutes: g.minutes })),
    playStart: manilaInstant(day, start).toISOString(), playEnd: manilaInstant(day, end).toISOString(),
    startManually: manual, warnBeforeMinutes: warn ? 5 : 0, allowFinishCurrent: finish,
  })

  const assign = async () => {
    if (!sel || !plan.length || busy) return
    setBusy(true)
    try {
      const editing = saved && active
      const d = editing
        ? await authFetch(`/api/game-plans/${saved.id}`, { method: 'PUT', body: body() })
        : await authFetch('/api/game-plans', { method: 'POST', body: body() })
      setSaved(d.plan)
      // Home practice: create or replace the home plan (or switch it off when "Therapy session only" is chosen).
      let homeNote = ''
      if (homeOn && homeGames.length) {
        const hb = homeBody(home, { patientId: sel.patientId, day, sessionEnd: sel.end, sessionPlanId: d.plan?.id, appointmentId: sel.id, games: homeGames.map((g) => ({ gameId: g.gameId, source: 'session' })) })
        const r = await authFetch('/api/home-practice-plans', { method: 'POST', body: hb })
        setHomePlan(r.plan)
        homeNote = ` and can practice at home until ${homeSummary(home).split('until ')[1]}`
      } else if (!homeOn && homePlan) {
        await authFetch(`/api/home-practice-plans/${homePlan.id}`, { method: 'PATCH', body: { status: 'cancelled' } })
        setHomePlan(null)
      }
      setEditing(false); await live.refresh()
      onToast?.(`${first} will see ${plan.length} game${plan.length === 1 ? '' : 's'} from ${fmt12(start)} to ${fmt12(end)}${homeNote}.`)
      await load()
      onAssigned?.()
    } catch (e) { onToast?.(e.message || 'Could not assign these games.') } finally { setBusy(false) }
  }
  const extend = async (minutes) => {
    try {
      const d = await authFetch(`/api/game-plans/${saved?.id || lv.planId}/extend`, { method: 'POST', body: { minutes } })
      setSaved(d.plan); await live.refresh()
      toast?.(`Added ${minutes} minutes. ${first} sees the new end time within a few seconds.`)
    } catch (e) { onToast?.(e.message) }
  }
  const act = async (action) => {
    try {
      if (!saved && lv) { const d = await authFetch(`/api/game-plans/${lv.planId}/${action}`, { method: 'POST' }); setSaved(d.plan); await load(); await live.refresh(); return }
      const d = action === 'cancel'
        ? (await authFetch(`/api/game-plans/${saved.id}`, { method: 'DELETE' }), { plan: null })
        : await authFetch(`/api/game-plans/${saved.id}/${action}`, { method: 'POST' })
      setSaved(d.plan)
      if (d.plan) { setStart(manilaHHMM(d.plan.playStart)); setEnd(manilaHHMM(d.plan.playEnd)) }
      await load(); await live.refresh()
    } catch (e) { onToast?.(e.message) }
  }

  const doneCount = saved ? saved.games.filter((g) => g.status === 'done').length : 0
  const playing = saved?.games.find((g) => g.status === 'in_progress')
  const statusText = !saved ? '' : saved.status === 'ended' ? `Ended · ${doneCount} of ${saved.games.length} done`
    : saved.status === 'paused' ? 'Paused'
      : saved.status === 'scheduled' ? (saved.startManually ? 'Not started — press Start play time' : `Starts at ${fmt12(manilaHHMM(saved.playStart))}`)
        : playing ? `Playing ${playing.name} · ${doneCount} of ${saved.games.length} done` : `Open now · ${doneCount} of ${saved.games.length} done`

  if (error) return <p className="ag-error">{error}</p>
  if (!sessions) return <p className="ag-muted">Loading your schedule…</p>

  return (
    <div className="ag-grid">
      {/* Today's schedule */}
      <section className="ag-card ag-schedule">
        <div className="ag-head"><span className="ag-icon"><Calendar size={20} /></span><div><h3>Today&apos;s Schedule</h3><p>{sessions.length} session{sessions.length === 1 ? '' : 's'}</p></div></div>
        {sessions.length === 0 && <p className="ag-muted">No sessions with your assigned patients today.</p>}
        {sessions.map((s) => {
          const [bg, fg] = colorOf(s.patientName)
          const nowMin = (() => { const d = new Date(Date.now() + 8 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes() })()
          const inSession = nowMin >= toMin(s.start) && nowMin < toMin(s.end)
          const sl = live.plans.get(s.patientId)
          const left = sl ? secondsLeft(sl, live.offset) : 0
          const pill = sl
            ? (sl.status === 'ended' ? ['Ended', 'set'] : sl.status === 'paused' ? ['Paused', 'paused'] : sl.status === 'scheduled' ? ['Scheduled', 'sched'] : [`${mmss(left)} left`, 'live'])
            : s.plan && s.plan.status !== 'cancelled' ? ['Games set', 'set'] : inSession ? ['In session', 'live'] : ['To do', 'todo']
          const mini = sl ? (sl.status === 'ended' ? `Time's up · ${sl.summary.done} of ${sl.summary.total} done` : sl.status === 'scheduled' ? (sl.startManually ? 'Waiting to start' : `Starts ${fmt12(manilaHHMM(sl.playStart))}`) : sl.status === 'paused' ? 'Paused' : sl.nowPlaying ? `Playing · ${sl.nowPlaying.name}` : 'Open now') : null
          const used = sl && sl.totalSeconds ? Math.min(100, Math.round(((sl.totalSeconds - left) / sl.totalSeconds) * 100)) : 0
          return (
            <button key={s.id} type="button" className={`ag-session${selId === s.id ? ' on' : ''}`} onClick={() => setSelId(s.id)}>
              <span className="ag-time">{s.start}</span>
              <span className="ag-avatar" style={{ background: bg, color: fg }}>{initials(s.patientName)}</span>
              <span className="ag-sinfo"><b>{s.patientName}</b><small>{mini || `${s.therapyTypes.map((t) => TYPE_LABEL[t] || cap(t)).join(', ') || s.sessionType}${s.plan ? ` · ${s.plan.gamesCount} games set` : ' · not set'}`}</small>{sl && <span className="ag-mini"><i style={{ width: `${used}%` }} /></span>}</span>
              <span className={`ag-pill ${pill[1]}`}>{pill[0]}</span>
            </button>
          )
        })}
        {sel && lv && (
          <div className="ag-alerts">
            <div className="ag-alerts-head">
              <span><Bell size={18} aria-hidden="true" /> <b>Alerts</b>{lv.alerts.length > 0 && <em>{lv.alerts.length}</em>}<small>{first}</small></span>
              <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? 'Turn alert sound on' : 'Mute alert sound'}>{muted ? <BellOff size={16} /> : <Bell size={16} />}</button>
            </div>
            {lv.alerts.length === 0 && <p className="ag-muted">All quiet. Alerts appear here.</p>}
            {lv.alerts.map((a) => (
              <div key={a.key} className={`ag-alert ${a.type}`}>
                {a.type === 'idle' ? <Hand size={18} /> : a.type === 'offline' ? <WifiOff size={18} /> : a.type === 'timeup' ? <Clock size={18} /> : <AlertTriangle size={18} />}
                <div><b>{a.message}</b><small>{a.detail || (a.type === 'idle' ? `${first} may need help or a break.` : '')}<span> {new Date(a.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })}</span></small></div>
              </div>
            ))}
          </div>
        )}
      </section>

      {!sel ? <section className="ag-card ag-empty"><p className="ag-muted">Select a session to assign games.</p></section> : (
        <div className="ag-right">
          {(sel.plan || lv || sel.completed || sel.home || homePlan) && (
            <div className="hp-session-block">
              <div>
                <b><House size={16} aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 6 }} />{homePlan || sel.home ? `${first} has home practice` : sel.completed ? `${first}'s session is complete` : `Send games home after the session`}</b>
                <small>{homePlan ? `${homePlan.games.length} game${homePlan.games.length === 1 ? '' : 's'} · ${homeSummary(homeFromPlan(homePlan))}` : 'Pick which games to keep practicing at home, based on how the session went.'}</small>
              </div>
              <button type="button" className="hp-btn" onClick={() => navigate(`/therapist/assign-games/${sel.id}/home`)}><House size={16} aria-hidden="true" /> {homePlan || sel.home ? 'Manage home practice' : 'Send games home'}</button>
            </div>
          )}
          {showMonitor && <PlaytimeMonitor lv={lv} first={first} offset={live.offset} today={day} onAct={act} onExtend={extend} onEdit={() => setEditing(true)} onToast={toast} />}
          {!showMonitor && (<div className="ag-two"><div className="ag-left">
          {/* Play time */}
          <section className="ag-card">
            <div className="ag-time-grid">
              <div>
                <h3 className="ag-h"><Timer size={20} /> Play time for {first}</h3>
                <p className="ag-sub">Games unlock only inside this time window</p>
                <div className="ag-times">
                  <label className="ag-timebox"><small>STARTS</small><input type="time" value={start} onChange={(e) => { setStart(e.target.value); setCustom(true) }} /></label>
                  <span className="ag-arrow">→</span>
                  <label className="ag-timebox"><small>ENDS</small><input type="time" value={end} onChange={(e) => { setEnd(e.target.value); setCustom(true) }} /></label>
                </div>
                <div className="ag-quick">
                  {QUICK.map((m) => <button key={m} type="button" className={!custom && windowMin === m ? 'on' : ''} onClick={() => quick(m)}>{m} min</button>)}
                  <button type="button" className={custom || !QUICK.includes(windowMin) ? 'on' : ''} onClick={() => setCustom(true)}>Custom</button>
                </div>
              </div>
              <div className="ag-toggles">
                <Toggle on={manual} onChange={setManual} label={'Start when I press "Start play time"'} />
                <Toggle on={warn} onChange={setWarn} label="Warn patient 5 min before time ends" />
                <Toggle on={finish} onChange={setFinish} label="Let patient finish the current game after time ends" />
                <Toggle on disabled onChange={() => {}} label="Lock all other games during the session" />
              </div>
            </div>
            <div className="ag-bar" aria-hidden="true">
              <i className="w" style={{ flex: Math.max(warmup, 1) }} /><i className="g" style={{ flex: Math.max(Math.min(used, windowMin), 0.0001) }} /><i className="f" style={{ flex: Math.max(free, 0.0001) }} />
            </div>
            <div className="ag-legend"><span><b className="d w" /> Warm-up / wrap-up {warmup} min</span><span><b className="d g" /> Games planned {used} min</span><span><b className="d f" /> Free {Math.max(free, 0)} min of {windowMin}</span><em>Session {fmt12(sel.start)} – {fmt12(sel.end)}</em></div>
          </section>

          {/* Where can the patient play these games? */}
          <section className="hp-card">
            <div className="hp-head">
              <span className="ag-icon"><House size={20} aria-hidden="true" /></span>
              <div><h3>Where can {first} play these games? <span className="hp-new">NEW</span></h3><p>After the session, keep the same games unlocked so {first} can keep practicing at home.</p></div>
            </div>
            <div className="hp-opts" role="radiogroup" aria-label="Where can the patient play these games">
              <button type="button" role="radio" aria-checked={!homeOn} className={`hp-opt${!homeOn ? ' on' : ''}`} onClick={() => setHomeOn(false)}>
                <span className="dot" /><span><b>Therapy session only</b><small>Games lock again at {fmt12(end)} when play time ends.</small></span>
              </button>
              <button type="button" role="radio" aria-checked={homeOn} className={`hp-opt${homeOn ? ' on' : ''}`} onClick={() => setHomeOn(true)}>
                <span className="dot" /><span><b>Session + home practice</b><small>Same games stay unlocked at home after the session, so {first} can practice and you can track progress.</small></span>
              </button>
            </div>
            {homeOn && home && <HomeSettingsForm value={home} onChange={setHome} first={first} sessionEnd={sel.end} nextSession={nextSession} />}
          </section>

          {/* Games */}
            <section className="ag-card">
              <h3 className="ag-h">Games for {first}</h3>
              <p className="ag-sub">{sel.condition || 'No condition on file'} · {sel.therapyTypes.map((t) => TYPE_LABEL[t] || cap(t)).join(', ').toLowerCase() || 'session'} session</p>
              <div className="ag-filters">
                <label className="ag-search"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games…" /></label>
                <div className="ag-seg">{['all', 'easy', 'medium', 'hard'].map((d) => <button key={d} type="button" className={diff === d ? 'on' : ''} onClick={() => setDiff(d)}>{cap(d)}</button>)}</div>
                <div className="ag-areas" role="group" aria-label="Area">
                  <button type="button" className={typeValue === 'all' ? 'on' : ''} onClick={() => setType('all')}>All</button>
                  {typeOptions.map((t) => <button key={t} type="button" className={typeValue === t ? 'on' : ''} onClick={() => setType(t)}>{TYPE_LABEL[t]}</button>)}
                </div>
                <label className="ag-select">Sort: <select value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><ChevronDown size={14} /></label>
              </div>
              <div className="ag-games">
                {shownGames.length === 0 && <p className="ag-muted">No games match.</p>}
                {shownGames.map((g) => {
                  const added = plan.some((p) => p.gameId === g.id)
                  const fits = added || g.minutes <= free
                  return (
                    <div key={g.id} className={`ag-game${added ? ' added' : ''}`}>
                      <span className="ag-gtile" style={{ background: colorOf(g.name)[1] }} aria-hidden="true">{g.name.charAt(0).toUpperCase()}</span>
                      <div className="ag-tags"><span className="t">{TYPE_LABEL[g.therapyType] || cap(g.therapyType)}</span><span className={`d ${g.difficulty}`}>{cap(g.difficulty)}</span></div>
                      <h4>{g.name}</h4><p>{g.description}</p>
                      <div className="ag-gfoot">
                        <span><Clock size={14} /> {g.minutes} min</span>
                        {added
                          ? <button type="button" className="ag-add on" onClick={() => remove(g.id)}><Check size={15} /> Added</button>
                          : <button type="button" className="ag-add" disabled={!fits} title={fits ? '' : `Needs ${g.minutes} min, ${Math.max(free, 0)} min free`} onClick={() => add(g)}><Plus size={15} /> Add</button>}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          </div>

            {/* Assigned exercises: the summary the patient's Assigned Exercises page shows */}
            <aside className="ag-card ag-plan ag-side">
              <div className="ag-head"><span className="ag-icon"><Play size={20} /></span><div><h3>Today&apos;s game plan</h3><p>Patient plays in this order</p></div></div>
              {plan.length === 0 && <p className="ag-muted">Add games from the list.</p>}
              <ol>
                {plan.map((g, i) => (
                  <li key={g.gameId} draggable onDragStart={() => { dragFrom.current = i }} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(i)}>
                    <GripVertical size={16} className="grip" aria-hidden="true" />
                    <span className="n">{i + 1}</span><b>{g.name}</b>
                    <span className={`d ${g.difficulty}`}>{cap(g.difficulty)}</span>
                    {homeOn && (
                      <span className="hp-chips" style={{ flexBasis: '100%', paddingLeft: 56 }}>
                        <span className="hp-chip s">In session</span>
                        {g.atHome !== false && <span className="hp-chip h">At home</span>}
                        <label className="hp-also"><input type="checkbox" checked={g.atHome !== false} onChange={(e) => setAtHome(g.gameId, e.target.checked)} /> Also at home</label>
                      </span>
                    )}
                    <label className="ag-min"><input type="number" min="1" max="60" value={g.minutes} onChange={(e) => setMin(g.gameId, e.target.value)} aria-label={`Minutes for ${g.name}`} /> min</label>
                    <button type="button" onClick={() => remove(g.gameId)} aria-label={`Remove ${g.name}`}><X size={16} /></button>
                  </li>
                ))}
              </ol>
              <div className={`ag-planbar${free < 0 ? ' over' : ''}`} role="img" aria-label={`${used} of ${windowMin} minutes planned`}><i style={{ width: `${windowMin ? Math.min(100, Math.round((used / windowMin) * 100)) : 0}%` }} /></div>
              <div className={`ag-total${free < 0 ? ' over' : ''}`}><b>{plan.length} game{plan.length === 1 ? '' : 's'}</b><span>{used} of {windowMin} min · <em>{free < 0 ? `${-free} min over` : `${free} min free`}</em></span></div>
              <button type="button" className="ag-assign" disabled={!plan.length || free < 0 || windowMin <= 0 || busy} onClick={assign}>
                <Send size={18} /> {busy ? 'Saving…' : saved && active ? `Update ${plan.length || ''} game${plan.length === 1 ? '' : 's'} for ${first}`.replace('  ', ' ') : `Assign ${plan.length || ''} game${plan.length === 1 ? '' : 's'} to ${first}`.replace('  ', ' ')}
              </button>
              <p className="ag-note"><Info size={14} /> These show in Assigned Exercises on {first}&apos;s account. {first} sees only these {plan.length} game{plan.length === 1 ? '' : 's'} from {fmt12(start)} to {fmt12(end)}.</p>
              {homeOn && home && <p className="hp-summary"><House size={14} aria-hidden="true" /> {homeGames.length ? `At home (${homeGames.length} game${homeGames.length === 1 ? '' : 's'}): ${homeSummary(home)}` : 'No game is set for home yet. Tick "Also at home" on a game.'}</p>}

              {saved && saved.status !== 'cancelled' && (
                <div className={`ag-live ${saved.status}`}>
                  <b>{statusText}</b>
                  <div className="ag-live-btns">
                    {saved.status === 'scheduled' && saved.startManually && <button type="button" onClick={() => act('start')}><Play size={14} /> Start play time</button>}
                    {saved.status === 'active' && <button type="button" onClick={() => act('pause')}><Pause size={14} /> Pause</button>}
                    {saved.status === 'paused' && <button type="button" onClick={() => act('resume')}><Play size={14} /> Resume</button>}
                    {(saved.status === 'active' || saved.status === 'paused' || saved.status === 'scheduled') && <button type="button" className="danger" onClick={() => act('end')}><Square size={14} /> End now</button>}
                    {active && <button type="button" onClick={() => act('cancel')}>Cancel plan</button>}
                  </div>
                </div>
              )}
            </aside>
          </div>)}
        </div>
      )}
      {undo && <div className="ag-undo" role="status"><span>{undo.msg}</span><button type="button" onClick={async () => { try { await undo.action.run(); } catch (e) { onToast?.(e.message) } setUndo(null) }}>{undo.action.label}</button></div>}
    </div>
  )
}
