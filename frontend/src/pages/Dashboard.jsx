// Patient Home (/dashboard). Everything comes from GET /api/patient/home for the signed-in patient.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Accessibility, Bell, Brain, Calendar, Check, Clock, FileText, Gamepad2, Hand, Info, MapPin, Mic, Navigation, NotebookPen, Phone, Play, Upload as UploadIcon } from 'lucide-react'
import GettingStarted, { Cheer, HomeTherapy } from './patient/GettingStarted'
import PatientSidebar from '../components/PatientSidebar'
import SyncStatus from '../offline/SyncStatus'
import useClinicPlan from '../hooks/useClinicPlan'
import { Upload } from '../components/GuardianBookings'
import { Chip, Dialog, ProfileFrame, Row } from '../components/profile/shared'
import { authFetch, getSessionToken } from '../utils/session'
import { flowApi } from '../utils/bookingFlowApi'
import { formatClock } from '../utils/availabilitySlots'
import SectionBoundary from '../components/SectionBoundary'
import './PageWithSidebar.css'
import './admin/AdminPages.css'
import './patient/PatientHome.css'

const TZ = 'Asia/Manila'
const dayOf = (key, opts) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
const stamp = (d) => new Date(d).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const inDaysText = (n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`)
const ago = (d, now = Date.now()) => {
  const mins = Math.max(0, Math.floor((now - new Date(d).getTime()) / 60000))
  if (mins < 60) return mins < 1 ? 'just now' : `${mins}m ago`
  return mins < 1440 ? `${Math.floor(mins / 60)}h ago` : `${Math.floor(mins / 1440)}d ago`
}
const surname = (name) => String(name || 'your therapist')

const STATES = {
  awaiting_payment_check: { chip: 'Payment being checked', tone: 'warn', icon: Clock },
  awaiting_therapist: { chip: 'Waiting for therapist', tone: 'info', icon: Clock },
  payment_rejected: { chip: 'Payment needs a new receipt', tone: 'warn', icon: Info },
  confirmed: { chip: 'Confirmed', tone: 'ok', icon: Check },
}
function message(a) {
  if (a.stage === 'awaiting_payment_check') return { tone: 'warn', icon: Clock, text: `The clinic is checking your receipt.${a.holdUntil ? ` Your slot is held until ${stamp(a.holdUntil)}.` : ''}` }
  if (a.stage === 'awaiting_therapist') return { tone: 'info', icon: Check, text: `${a.verified ? 'Payment verified. ' : ''}${surname(a.therapist)} will confirm your session soon.` }
  if (a.stage === 'payment_rejected') return { tone: 'warn', icon: Info, text: `${a.reason || 'The clinic could not accept your receipt. Upload a new one to keep your slot.'}${a.holdUntil ? ` Held until ${stamp(a.holdUntil)}.` : ''}` }
  return { tone: 'ok', icon: Check, text: a.verified ? `Payment verified by the clinic.${a.receipt ? ` Receipt ${a.receipt}.` : ''}` : 'Your therapist confirmed this session. Payment is due at the clinic.' }
}

export function AppointmentCard({ a, firstVisit, onDetails, onCancel, onUpload, onCalendar }) {
  const navigate = useNavigate()
  if (!a) {
    return (
      <section className="pf-card ph-appt" aria-label="Upcoming appointment">
        <h2>Upcoming appointment</h2>
        <div className={`ph-empty${firstVisit ? ' stacked' : ''}`}>
          <img src="/pao-plush.png" alt="" />
          <div><h3>No session booked yet</h3><p>{firstVisit ? 'Pick a day and time.' : 'Pick a day and time with your therapist.'} Your slot is held for 24 hours while the clinic checks your payment.</p></div>
          <button type="button" className="pf-btn primary" data-writes onClick={() => navigate('/appointments')}>Book a session</button>
        </div>
      </section>
    )
  }
  const state = STATES[a.stage]
  const msg = message(a)
  const toTherapist = () => navigate(a.therapistId ? `/messages?with=${a.therapistId}` : '/messages')
  return (
    <section className="pf-card ph-appt" aria-label="Upcoming appointment">
      <h2>Upcoming appointment</h2>
      <div className="ph-title">
        <span className="pf-ico"><Calendar size={20} aria-hidden="true" /></span>
        <div><h3>{a.service}</h3><p>{[a.therapist && `with ${a.therapist}`, a.branch].filter(Boolean).join(' · ')}</p></div>
        <Chip tone={state.tone} icon={state.icon}>{state.chip}</Chip>
      </div>
      <div className="ph-when">
        <span><Calendar size={17} aria-hidden="true" /> {dayOf(a.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
        <span><Clock size={17} aria-hidden="true" /> {formatClock(a.start)}{a.end ? ` - ${formatClock(a.end)}` : ''}</span>
        {a.stage === 'confirmed' && <Chip tone="warn">{inDaysText(a.inDays)}</Chip>}
      </div>
      <p className={`ph-msg ${msg.tone}`}><msg.icon size={16} aria-hidden="true" /> <span>{msg.text}</span></p>
      <div className="ph-actions">
        {a.stage === 'payment_rejected' && <button type="button" className="pf-btn primary" onClick={onUpload}><UploadIcon size={16} aria-hidden="true" /> Upload new receipt</button>}
        <button type="button" className={`pf-btn${a.stage === 'payment_rejected' ? '' : ' primary'}`} onClick={onDetails}>View details</button>
        {a.stage === 'awaiting_payment_check' && <button type="button" className="pf-btn" data-writes onClick={onCancel}>Cancel request</button>}
        {a.stage === 'awaiting_therapist' && <button type="button" className="pf-btn" onClick={toTherapist}>Message therapist</button>}
        {a.stage === 'confirmed' && <><button type="button" className="pf-btn" onClick={toTherapist} title="Message your therapist to move this session">Reschedule</button><button type="button" className="pf-btn" onClick={onCalendar}>Add to calendar</button></>}
      </div>
      {a.more > 0 && <Link className="ph-more" to="/appointments">+{a.more} more</Link>}
    </section>
  )
}

function Donut({ percent, color, size, stroke, children }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <span className="ph-donut">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e6efeb" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, Math.max(0, percent)) / 100)} />
      </svg>
      {children && <span>{children}</span>}
    </span>
  )
}
const Ring = ({ label, value, percent, color }) => <div className="ph-ring"><Donut percent={percent} color={color} size={44} stroke={6} /><div><small>{label}</small><strong>{value}</strong></div></div>

function welcomeLine(d, games) {
  const next = d.nextConfirmed
  const session = next ? (d.weekSessions > 1 ? `You have ${d.weekSessions} sessions in the next 7 days.` : `Your next session is on ${dayOf(next, { weekday: 'long', month: 'short', day: 'numeric' })}.`) : 'You have no confirmed session yet.'
  if (!games || !d.stats) return session
  const { streak, playedToday } = d.stats
  const play = streak ? (playedToday ? `You are on a ${streak} day streak.` : `Play one game today to keep your ${streak} day streak going.`) : 'Play a game today to start a streak.'
  return `${session} ${play}`
}

function Bellbox({ email, count, onRead }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(null)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])
  const toggle = async () => {
    setOpen((o) => !o)
    if (open) return
    try {
      const data = await authFetch('/api/notifications', { query: { email } })
      setItems(data.notifications || [])
      if (data.unread) { await authFetch('/api/notifications', { method: 'POST', body: { email } }); onRead() }
    } catch { setItems([]) }
  }
  return (
    <div className="ph-bell" ref={box}>
      <button type="button" className="ph-iconbtn" onClick={toggle} aria-expanded={open} aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}><Bell size={20} aria-hidden="true" />{count > 0 && <span className="ph-badge">{count > 99 ? '99+' : count}</span>}</button>
      {open && (
        <div className="ph-pop">
          {!items ? <div>Loading…</div> : !items.length ? <div>No notifications.</div> : items.slice(0, 10).map((n) => <div key={n.id || n._id}><strong>{n.title}</strong><p>{n.body}</p></div>)}
        </div>
      )}
    </div>
  )
}

const TYPES = [
  ['occupational', 'Occupational Therapy', 'Improve daily skills', Hand],
  ['speech', 'Speech Therapy', 'Support speech and language', Mic],
  ['physical', 'Physical Therapy', 'Improve movement and strength', Accessibility],
  ['cognitive', 'Cognitive Therapy', 'Enhance thinking and learning', Brain],
]

// data-writes marks buttons that change data: switched off (with a tooltip) in a Super Admin read-only view.
// Builds its content during its OWN render, so SectionBoundary around it catches a crash in that content.
const RenderNow = ({ render }) => render()

export default function Dashboard({ onLogout, user, betaTier }) {
  const navigate = useNavigate()
  const plan = useClinicPlan(user?.role === 'Patient')
  const games = plan.gamified !== false // games unlock with the clinic's plan
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [dialog, setDialog] = useState(null)
  const [busy, setBusy] = useState(false)
  const [cheer, setCheer] = useState(null) // XP just awarded for finishing Getting started
  const claiming = useRef(false)

  // Never a skeleton forever: a request that hangs (bad network, a stuck function) ends in an error with Retry, and an
  // answer without the expected shape is an error too, not a blank page.
  const load = useCallback(async (fresh = false) => {
    setError('')
    let timer
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Your home page is taking too long to load.')), 20000) })
      const home = await Promise.race([authFetch('/api/patient/home', fresh ? { query: { fresh: '1' } } : {}), timeout])
      if (!home || typeof home !== 'object' || !home.firstName) throw new Error('We could not load your home page.')
      setData(home)
    } catch (e) {
      console.warn('patient home:', e.status || '', e.message)
      setError(e.status === 503 ? 'TherapyPro is being updated. Your home page comes back when the update is done.' : (e.message || 'We could not load your home page.'))
    } finally { clearTimeout(timer) }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { const again = () => load(); window.addEventListener('focus', again); return () => window.removeEventListener('focus', again) }, [load])
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t) }, [toast])

  // All steps finished: the server checks them again and awards the XP once.
  const onboarding = data?.onboarding
  const allDone = Boolean(onboarding?.show && onboarding.done === onboarding.steps.length)
  const firstVisit = Boolean(onboarding?.show && !allDone)
  useEffect(() => {
    if (!allDone || claiming.current) return
    claiming.current = true
    authFetch('/api/patient/onboarding/complete', { method: 'POST', body: {} })
      .then((out) => { if (out.awarded) setCheer(out.awarded); return load(true) })
      .catch((e) => console.warn('getting started:', e.message))
      .finally(() => { claiming.current = false })
  }, [allDone, load])

  const a = data?.appointment
  const cancel = async () => {
    setBusy(true)
    try { await flowApi.cancelRequest(a.id); setDialog(null); setToast('Your request was cancelled.'); await load(true) } catch (e) { setDialog(null); setToast(e.message) }
    setBusy(false)
  }
  const calendar = async () => {
    try {
      const res = await fetch(`/api/patient/appointments/${a.id}/ics`, { headers: { Authorization: `Bearer ${getSessionToken()}` } })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not create the calendar file.')
      const url = URL.createObjectURL(await res.blob())
      const link = Object.assign(document.createElement('a'), { href: url, download: 'therapypro-session.ics' })
      document.body.appendChild(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setToast(e.message) }
  }

  const state = { profile: data, error, load: () => load(true), toast }
  return (
    <div className="page-with-sidebar admin-page-shell ph-page">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content admin-page-content">
        <button className="mobile-menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        <div className="page-header admin-page-header">
          <div>
            <h1>{data ? `${data.greeting}, ${data.firstName}` : 'Home'}</h1>
            <p>{data ? [dayOf(data.date, { weekday: 'long', month: 'short', day: 'numeric' }), data.branch?.name].filter(Boolean).join(' · ') : ' '}</p>
          </div>
          <div className="pf-chips-row"><SyncStatus />{data && <Bellbox email={user?.email} count={data.unread} onRead={() => setData((d) => ({ ...d, unread: 0 }))} />}<span className="pf-role">Patient</span></div>
        </div>
        <div className="admin-content-container">
          <ProfileFrame state={state}>
            {(d) => (
              <SectionBoundary name="patient home" resetKey={d} onRetry={() => load(true)} message="Something went wrong showing your home page.">
              <RenderNow render={() => (
              <div className={`ph${firstVisit ? ' first' : ''}`}>
                <section className="pf-card ph-welcome" aria-label="Welcome">
                  <div>
                    <h2>{firstVisit ? 'Welcome to TherapyPro' : 'Welcome back'}, {d.firstName}</h2>
                    <p>{firstVisit ? `Let us get you started. ${d.onboarding.steps.length === 3 ? 'Three' : 'Two'} small steps and you are ready for your first session.` : welcomeLine(d, games)}</p>
                    {firstVisit && (
                      <div className="ph-bar ph-progress"><span role="progressbar" aria-valuemin={0} aria-valuemax={d.onboarding.steps.length} aria-valuenow={d.onboarding.done} aria-label="Getting started progress"><i style={{ width: `${(d.onboarding.done / d.onboarding.steps.length) * 100}%` }} /></span>{d.onboarding.done} of {d.onboarding.steps.length} steps</div>
                    )}
                    {!firstVisit && games && d.stats && (
                      <div className="ph-rings">
                        {d.stats.weekly && <Ring label="Weekly goals" value={`${d.stats.weekly.percent}% met`} percent={d.stats.weekly.percent} color="#234b3f" />}
                        <Ring label="Games this week" value={`${d.stats.gamesThisWeek} played`} percent={(d.stats.gamesThisWeek / 7) * 100} color="#6d4bea" />
                        <Ring label="Current streak" value={`${d.stats.streak} ${d.stats.streak === 1 ? 'day' : 'days'}`} percent={(d.stats.streak / 7) * 100} color="#e8892b" />
                      </div>
                    )}
                  </div>
                  <img className="ph-pao" src="/pao-plush.png" alt="Pao the panda" />
                  {games && d.level && (
                    <div className="ph-level">
                      <Donut percent={(d.level.xp / d.level.max) * 100} color="#e8892b" size={110} stroke={9}><b>{d.level.level}</b><small>Level</small></Donut>
                      <p>{d.level.xp} / {d.level.max} XP · {d.level.toNext} to level {d.level.level + 1}</p>
                      <button type="button" className="pf-btn play" data-writes onClick={() => navigate('/patient/gamified-activities')}><Play size={15} aria-hidden="true" /> Play a game</button>
                    </div>
                  )}
                </section>

                {firstVisit && <GettingStarted steps={d.onboarding.steps} />}

                <div className="ph-cols">
                  <AppointmentCard firstVisit={firstVisit} a={d.appointment} onDetails={() => setDialog('details')} onCancel={() => setDialog('cancel')} onUpload={() => setDialog('upload')} onCalendar={calendar} />
                  {!d.branch && (
                    <section className="pf-card ph-clinic" aria-label="Your clinic">
                      <h2>Your clinic</h2>
                      <div className="ph-blank"><span className="pf-ico"><MapPin size={20} aria-hidden="true" /></span><strong>No clinic yet</strong><p>Your clinic appears here after you book a session.</p></div>
                    </section>
                  )}
                  {d.branch && (
                    <section className="pf-card ph-clinic" aria-label="Your clinic">
                      <h2>Your clinic</h2>
                      <svg className="ph-map" viewBox="0 0 600 160" role="img" aria-label={`Map illustration for ${d.branch.name}`}>
                        <path d="M0 110 C120 70 190 150 300 100 S480 70 600 95" fill="none" stroke="#fff" strokeWidth="18" />
                        <path d="M180 0 L230 160 M430 0 L400 160" stroke="#fff" strokeWidth="9" />
                        <rect x="250" y="18" width="62" height="38" rx="8" fill="#d3e3db" /><rect x="460" y="110" width="62" height="38" rx="8" fill="#d3e3db" />
                        <path d="M300 106 c-14-18-22-28-22-40 a22 22 0 0 1 44 0 c0 12-8 22-22 40 z" fill="#234b3f" /><circle cx="300" cy="65" r="8" fill="#fff" />
                      </svg>
                      <h3>{d.branch.name}</h3>
                      <p>{d.branch.address}</p>
                      <div className="ph-clinic-meta">
                        {d.branch.hours && <span><Clock size={14} aria-hidden="true" /> {d.branch.hours}</span>}
                        {d.branch.phone && <span><Phone size={14} aria-hidden="true" /> {d.branch.phone}</span>}
                      </div>
                      <div className="ph-actions">
                        {d.branch.address && <a className="pf-btn primary" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${d.branch.name}, ${d.branch.address}`)}`} target="_blank" rel="noopener noreferrer"><Navigation size={16} aria-hidden="true" /> Get directions</a>}
                        {d.branch.phone && <a className="pf-btn" href={`tel:${d.branch.phone.replace(/[^\d+]/g, '')}`}><Phone size={16} aria-hidden="true" /> Call</a>}
                      </div>
                    </section>
                  )}
                  <div className="ph-right">
                    <section className="pf-card" aria-label="Notes from your therapist">
                      <div className="ph-head"><h2>Notes from your therapist</h2><button type="button" className="pf-btn sm" onClick={() => navigate('/notes')}>See all</button></div>
                      {!d.notes.length && <div className="ph-blank"><span className="pf-ico"><FileText size={20} aria-hidden="true" /></span><strong>No notes yet</strong><p>After your first session, {d.therapistName || 'your therapist'} will share progress notes and tips here.</p></div>}
                      {d.notes.map((n) => (
                        <article key={n.id} className="ph-note">
                          <span className="pf-ico"><NotebookPen size={18} aria-hidden="true" /></span>
                          <div>
                            <strong>{n.title}</strong>
                            {n.preview && <p>{n.preview}</p>}
                            {n.homework && <div className="ph-bar"><span role="progressbar" aria-valuemin={0} aria-valuemax={n.homework.goal} aria-valuenow={n.homework.done} aria-label="Homework progress"><i style={{ width: `${(n.homework.done / n.homework.goal) * 100}%` }} /></span>{n.homework.done} of {n.homework.goal} done</div>}
                            <em>{n.therapist} · {ago(n.sharedAt)}</em>
                          </div>
                        </article>
                      ))}
                    </section>
                    {firstVisit && <HomeTherapy items={d.homeTherapy} therapist={d.therapistName} canPlay={games} />}
                    {!firstVisit && games && d.practice && (
                      <section className="pf-card" aria-label="Today's practice">
                        <div className="ph-head"><h2>Today&apos;s practice</h2><Chip tone="xp">+{d.practice.xp} XP</Chip></div>
                        <div className="ph-practice">
                          <span className="pf-ico"><Gamepad2 size={20} aria-hidden="true" /></span>
                          <div><strong>{d.practice.name}</strong><p>{d.practice.open ? `From your therapist's home practice. Up to ${d.practice.minutes} minutes a day.` : 'Opens during your home practice time.'}</p></div>
                          <button type="button" className="pf-btn sm play" disabled={!d.practice.open} onClick={() => navigate('/patient/gamified-activities', { state: { play: d.practice.name } })}><Play size={14} aria-hidden="true" /> Play</button>
                        </div>
                      </section>
                    )}
                  </div>
                </div>

                <div className="ph-types-wrap">
                  <h2 className="ph-section">Therapy types</h2>
                  <div className="ph-types" style={{ marginTop: 12 }}>
                    {TYPES.map(([key, title, text, Icon]) => (
                      <div key={key} className={`ph-type ${key}`}>
                        <span className="pf-ico"><Icon size={19} aria-hidden="true" /></span>
                        {d.therapyPlan.includes(key) && <Chip>Your plan</Chip>}
                        <h3>{title}</h3><p>{text}</p>
                        {!d.therapyPlan.includes(key) && <small>Ask your therapist</small>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              )} />
              </SectionBoundary>
            )}
          </ProfileFrame>
        </div>
      </main>

      {cheer && <Cheer xp={cheer} onClose={() => setCheer(null)} />}
      {dialog === 'details' && a && (
        <Dialog title="Appointment details" onClose={() => setDialog(null)} footer={<><Link className="pf-btn" to="/appointments">Open Appointments</Link><button type="button" className="pf-btn primary" onClick={() => setDialog(null)}>Close</button></>}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            <Row icon={Calendar} label="When" note={a.mode}>{`${dayOf(a.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}, ${formatClock(a.start)}`}</Row>
            <Row icon={Info} label="Session" note={a.therapist ? `with ${a.therapist}` : undefined}>{a.service}</Row>
            <Row icon={MapPin} label="Where">{a.branch}</Row>
          </ul>
          <p className={`ph-msg ${message(a).tone}`}><span>{message(a).text}</span></p>
        </Dialog>
      )}
      {dialog === 'cancel' && a && (
        <Dialog title="Cancel this request?" onClose={() => setDialog(null)} locked={busy} footer={<><button type="button" className="pf-btn" onClick={() => setDialog(null)} disabled={busy}>Keep it</button><button type="button" className="pf-btn primary" onClick={cancel} disabled={busy}>{busy ? 'Cancelling…' : 'Cancel request'}</button></>}>
          <p className="pf-muted">Your time on {dayOf(a.date, { weekday: 'long', month: 'short', day: 'numeric' })} is released. If you already sent the payment, the clinic is told so it can check and refund it.</p>
        </Dialog>
      )}
      {dialog === 'upload' && a && <Upload booking={{ id: a.id, method: a.method }} onClose={() => setDialog(null)} onSent={() => { setDialog(null); setToast('New receipt sent.'); load(true) }} />}
    </div>
  )
}
