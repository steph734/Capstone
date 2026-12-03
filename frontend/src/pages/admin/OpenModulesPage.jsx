import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Building2, CalendarClock, Check, Clock, Eye, Info, RotateCcw, ShieldCheck, Star, UserRound, Wrench } from 'lucide-react'
import AdminPageShell from './AdminPageShell'
import { adminMenuItems } from './adminSidebarConfig'
import { authFetch } from '../../utils/session'
import ViewAsModal from '../../superAdmin/ViewAsModal'
import { enterView, homeFor } from '../../superAdmin/scopeSession'
import '../../superAdmin/superAdmin.css'

// /super-admin/open-modules (mockup 349). Options 1 (live, read-only), 2 (view as a user) and 3 (sandbox) together;
// option 4 (test accounts) stays as the fallback, managed on the System Maintenance page.
const MANILA = { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('en-US', MANILA) : '')

const TILES = [
  { key: 'owner', role: 'Owner', title: 'Owner module', sub: 'Branches, staff, sales and payments', icon: Building2, tone: 'green', items: ['All branches, live numbers', 'Payment checks and leave requests', 'Reports and billing'] },
  { key: 'therapist', role: 'Therapist', title: 'Therapist module', sub: 'Patients, sessions and notes', icon: UserRound, tone: 'blue', items: ['Calendar and appointments', 'Notes and progress', 'Home therapy plans'] },
  { key: 'patient', role: 'Patient', title: 'Patient module', sub: 'Home, progress and games', icon: Star, tone: 'purple', items: ['Home, appointments and notes', 'My Progress and games', 'Home therapy and profile'] },
]

export default function OpenModulesPage({ user, onLogout }) {
  const [ov, setOv] = useState(null)
  const [events, setEvents] = useState([])
  const [data, setData] = useState({ owner: 'live', therapist: 'live', patient: 'live' })
  const [viewAs, setViewAs] = useState(null) // role for the modal
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [flash, setFlash] = useState('')

  const load = useCallback(async () => {
    try {
      const [o, l] = await Promise.all([authFetch('/api/super-admin/overview'), authFetch('/api/super-admin/access-log')])
      setOv(o); setEvents(l.events || []); setError('')
    } catch (e) { setError(e.message || 'Could not load this page.') }
  }, [])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  useEffect(() => { if (!flash) return undefined; const t = setTimeout(() => setFlash(''), 5000); return () => clearTimeout(t) }, [flash])

  // Switch this tab to the view and land on that role's home (a full load, so no data of the Super Admin's pages lingers).
  const go = async (call) => {
    const u = await enterView(call, user)
    try { localStorage.setItem('currentUser', JSON.stringify(u)); localStorage.setItem('isAuthenticated', 'true') } catch { /* storage unavailable */ }
    window.location.assign(homeFor(u.role))
  }
  const openModule = async (tile) => {
    const mode = data[tile.key]
    if (mode === 'live' && tile.key !== 'owner') { setViewAs(tile.role); return } // a therapist / patient needs a subject: pick one
    setBusy(tile.key); setError('')
    try { await go(() => authFetch('/api/super-admin/module-open', { method: 'POST', body: { module: tile.key, data: mode } })) } catch (e) { setError(e.message || 'Could not open the module.'); setBusy('') }
  }
  const resetSandbox = async () => {
    if (!window.confirm('Reset the sandbox? All demo changes are replaced by the original demo data.')) return
    setBusy('reset'); setError('')
    try { await authFetch('/api/super-admin/sandbox/reset', { method: 'POST', body: {} }); setFlash('The sandbox is back to its demo data.'); await load() } catch (e) { setError(e.message || 'Could not reset the sandbox.') } finally { setBusy('') }
  }

  const m = ov?.maintenance
  const pill = m?.active
    ? <span className="om-pill amber"><Clock size={13} aria-hidden="true" /> Maintenance active · ends {fmtTime(m.endsAt)}</span>
    : <span className="om-pill green"><i aria-hidden="true" /> No maintenance right now</span>
  const tests = ov?.testAccounts ?? 0

  return (
    <AdminPageShell bare user={user} onLogout={onLogout} title="Open modules" subtitle={m?.active ? 'Use any module while users are locked out' : 'Use any module as the Super Admin, with live data, a real account or demo data'} menuItems={adminMenuItems} headerActions={pill}>
      <div className="om-wrap">
        {error && <p className="sa-note bad" role="alert">{error}</p>}
        {flash && <p className="sa-note ok" role="status"><Check size={15} aria-hidden="true" /> {flash}</p>}

        <section className={`om-banner ${m?.active ? 'warn' : 'calm'}`}>
          <span className="om-banner-icon" aria-hidden="true">{m?.active ? <Wrench size={22} /> : <ShieldCheck size={22} />}</span>
          <div className="om-banner-text">
            <b>{m?.active ? 'Maintenance is active. Users are locked out.' : m?.scheduled ? `Maintenance is scheduled: ${m.title || 'system update'}.` : 'Everyone can sign in right now.'}</b>
            <span>{m?.active ? 'You and your designated test accounts can still open every module. Everything you open here is logged.' : 'You can still open every module from here. Everything you open is logged.'}</span>
          </div>
          <span className="om-chip"><ShieldCheck size={13} aria-hidden="true" /> {tests} test account{tests === 1 ? '' : 's'} on</span>
          <Link className="sa-btn" to="/admin/system-maintenance#test-accounts">Edit test accounts</Link>
          <Link className="sa-btn" to="/admin/system-maintenance"><CalendarClock size={15} aria-hidden="true" /> {m?.active || m?.scheduled ? 'Manage downtime' : 'Schedule downtime'}</Link>
        </section>

        <div className="om-tiles">
          {TILES.map((t) => {
            const Icon = t.icon
            return (
              <section key={t.key} className="om-tile" aria-labelledby={`om-${t.key}`}>
                <header>
                  <span className={`om-tile-icon ${t.tone}`} aria-hidden="true"><Icon size={24} /></span>
                  <div><h2 id={`om-${t.key}`}>{t.title}</h2><small>{t.sub}</small></div>
                </header>
                <ul>{t.items.map((i) => <li key={i}><Check size={15} aria-hidden="true" /> {i}</li>)}</ul>
                <small className="om-eyebrow">OPEN WITH</small>
                <div className="om-seg" role="radiogroup" aria-label={`${t.title}: open with`}>
                  <button type="button" role="radio" aria-checked={data[t.key] === 'live'} className={data[t.key] === 'live' ? 'on' : ''} onClick={() => setData((d) => ({ ...d, [t.key]: 'live' }))}>Live data (read-only)</button>
                  <button type="button" role="radio" aria-checked={data[t.key] === 'sandbox'} className={data[t.key] === 'sandbox' ? 'on' : ''} onClick={() => setData((d) => ({ ...d, [t.key]: 'sandbox' }))}>Sandbox (demo)</button>
                </div>
                <button type="button" className="sa-btn primary wide" disabled={!!busy} onClick={() => openModule(t)}>
                  <ArrowLeftRight size={16} aria-hidden="true" /> {busy === t.key ? 'Opening…' : `Open ${t.role} module`}
                </button>
                {data[t.key] === 'live' && t.key !== 'owner' && <small className="om-hint">Live data needs a {t.role.toLowerCase()}: you pick one next.</small>}
                <button type="button" className="sa-btn wide" disabled={!!busy} onClick={() => setViewAs(t.role)}><Eye size={16} aria-hidden="true" /> View as a {t.role.toLowerCase()} user</button>
              </section>
            )
          })}
        </div>

        <div className="om-notes">
          <div><b>Live data</b><p>Real records, read-only. Nothing can be changed while you look around.</p></div>
          <div>
            <b>Sandbox</b><p>Fake patients and sessions. Click, book and save freely, nothing real is touched. No email or SMS is ever sent.</p>
            <button type="button" className="sa-link" disabled={busy === 'reset'} onClick={resetSandbox}><RotateCcw size={14} aria-hidden="true" /> {busy === 'reset' ? 'Resetting…' : 'Reset sandbox'}</button>
            {ov?.sandbox?.seededAt && <small className="om-hint">Demo data from {new Date(ov.sandbox.seededAt).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small>}
          </div>
          <div><b>View as a user</b><p>Open one real account. Needs a reason, expires in 30 minutes.</p></div>
        </div>

        <section className="om-card" aria-labelledby="om-log-h">
          <header><h2 id="om-log-h">{m?.active ? 'Access during this maintenance' : 'Recent Super Admin access'}</h2><Link className="sa-btn small" to="/admin/audit-logs">Open Audit Logs</Link></header>
          {events.length === 0 ? <p className="om-empty">Nothing yet. Opening a module or viewing as a user shows up here.</p> : (
            <ul className="om-log">
              {events.map((e) => (
                <li key={e.id}>
                  <time>{fmtTime(e.at)}</time><b>{e.who}</b><span>{e.what}</span><small>{e.detail}</small>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="om-foot"><Info size={14} aria-hidden="true" /> For big migrations or risky releases, use a separate staging copy (a Vercel preview with its own copy of the database). It is not part of this page.</p>
      </div>

      {viewAs && <ViewAsModal initialRole={viewAs} onClose={() => setViewAs(null)} onOpen={(call) => go(call)} />}
    </AdminPageShell>
  )
}
