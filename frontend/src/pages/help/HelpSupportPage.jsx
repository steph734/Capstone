import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bug, CalendarDays, ChevronLeft, CircleDollarSign, FileText, UserRound, Users } from 'lucide-react'
import OwnerPageShell from '../owner/OwnerPageShell'
import TherapistPageShell from '../therapist/TherapistPageShell'
import { getOwnerMenuItems } from '../owner/ownerSidebarConfig'
import { getTherapistMenuItems } from '../therapist/therapistSidebarConfig'
import PatientSidebar from '../../components/PatientSidebar'
import NotificationBell from '../../components/NotificationBell'
import SyncStatus from '../../offline/SyncStatus'
import '../PageWithSidebar.css'
import '../admin/AdminPages.css'
import './help.css'
import { announceChange, getSupportConfig } from './helpApi'
import { ROLE_CONFIG, relatedHelp } from './helpConfig'
import { ContactCard, FaqCard, GuideDialog, TipCard, Toast, TopCards, TopicsCard, useToast } from './HelpParts'
import TicketsPanel from './TicketsPanel'
import NewTicket from './NewTicket'
import TicketDetail, { TicketSide } from './TicketDetail'

const TOPIC_ICONS = [[CircleDollarSign, 'orange'], [CalendarDays, 'blue'], [Users, 'green'], [FileText, 'orange'], [UserRound, 'green'], [Bug, 'violet']]
const FALLBACK = { support: { online: true, replyHours: 4 }, topics: [], tip: '' }

function Related({ items, onOpen }) {
  if (!items.length) return null
  return (
    <section className="hs-card hs-related" aria-label="Pao found related help">
      <h2><img src="/pao.png" alt="" width="28" height="30" /> Pao found related help</h2>
      <ul>{items.map((r) => <li key={`${r.kind}-${r.title}`}><button type="button" onClick={() => onOpen(r.ref)}>{r.title}</button></li>)}</ul>
    </section>
  )
}

function Next({ hours }) {
  return (
    <section className="hs-card hs-next" aria-label="What happens next">
      <h2>What happens next</h2>
      <ol>
        <li><b>We read your ticket.</b> It goes straight to our support team.</li>
        <li><b>We reply in about {hours} {hours === 1 ? 'hour' : 'hours'}.</b> You get a notification and an orange dot on Pao.</li>
        <li><b>You reply or resolve.</b> Mark it as resolved when it is fixed.</li>
      </ol>
    </section>
  )
}

function Body({ user, role }) {
  const [params, setParams] = useSearchParams()
  const cfg = ROLE_CONFIG[role]
  const owner = role === 'Owner'
  const [data, setData] = useState({ config: FALLBACK, options: {} })
  const [guide, setGuide] = useState(null)
  const [subject, setSubject] = useState('')
  const [typed, setTyped] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [toast, showToast] = useToast()

  useEffect(() => { getSupportConfig().then((d) => setData({ config: d.config || FALLBACK, options: d.options || {} })).catch(() => {}) }, [])
  useEffect(() => { const t = setTimeout(() => setTyped(subject), 400); return () => clearTimeout(t) }, [subject])

  const ticketId = params.get('ticket')
  const view = ticketId ? 'detail' : params.get('new') ? 'new' : 'list'
  const go = useCallback((next) => setParams(next, { replace: false }), [setParams])
  const toList = () => { setSubject(''); setTyped(''); setRefreshKey((k) => k + 1); go({}) }
  const hours = data.config.support?.replyHours || 4
  const related = useMemo(() => relatedHelp(typed, data.config.topics, data.config.faq), [typed, data.config])
  const [detail, setDetail] = useState(null)

  const sent = (out) => {
    announceChange()
    showToast(`Ticket sent. We will reply within about ${hours} ${hours === 1 ? 'hour' : 'hours'}.`)
    setSubject(''); setTyped('')
    go({ ticket: out._id })
  }

  const topics = <TopicsCard title={cfg.topicsTitle} sub={cfg.topicsSub} topics={data.config.topics} icons={TOPIC_ICONS} onOpen={setGuide} />
  const tip = <TipCard text={data.config.tip} />

  return (
    <div className="hs">
      {view === 'list' && <TopCards cfg={cfg} support={data.config.support} onNew={() => go({ new: '1' })} />}
      {view === 'detail' && (
        <button type="button" className="hs-back page" onClick={toList}><ChevronLeft size={16} aria-hidden="true" /> Back to My tickets</button>
      )}
      <div className="hs-grid">
        <div className="hs-main">
          {view === 'list' && (
            <>
              <TicketsPanel cfg={cfg} owner={owner} refreshKey={refreshKey} onOpen={(id) => go({ ticket: id })} onNew={() => go({ new: '1' })} />
              {cfg.faq && <FaqCard faq={data.config.faq || []} />}
            </>
          )}
          {view === 'new' && (
            <NewTicket role={role} cfg={cfg} options={data.options} replyHours={hours}
              initial={{ subject: params.get('subject') || '', message: params.get('message') || '' }}
              onSubject={setSubject} onCancel={toList} onSent={sent} />
          )}
          {view === 'detail' && <TicketDetail id={ticketId} role={role} onBack={toList} onLoaded={setDetail} showToast={showToast} />}
        </div>
        <aside className="hs-aside">
          {view === 'list' && <>{cfg.contact && <ContactCard contact={data.config.contact} />}{topics}{tip}</>}
          {view === 'new' && <><Related items={related} onOpen={setGuide} />{tip}<Next hours={hours} /></>}
          {view === 'detail' && <>{detail && <TicketSide ticket={detail} role={role} replyHours={hours} />}{!detail && topics}</>}
        </aside>
      </div>
      {guide && <GuideDialog topic={guide} onClose={() => setGuide(null)} />}
      <Toast text={toast} />
    </div>
  )
}

// /help for the Owner, the Therapist and the Patient: one page, only ROLE_CONFIG (helpConfig.js) and the shell differ.
export default function HelpSupportPage({ user, onLogout, betaTier }) {
  const role = ROLE_CONFIG[user?.role] ? user.role : 'Patient'
  const cfg = ROLE_CONFIG[role]
  const [open, setOpen] = useState(false)

  if (role === 'Owner') {
    return <OwnerPageShell user={user} onLogout={onLogout} title="Help & Support" subtitle={cfg.subtitle} menuItems={getOwnerMenuItems(betaTier)} betaTier={betaTier} bare><Body user={user} role={role} /></OwnerPageShell>
  }
  if (role === 'Therapist') {
    return <TherapistPageShell user={user} onLogout={onLogout} title="Help & Support" subtitle={cfg.subtitle} menuItems={getTherapistMenuItems(betaTier)} bare><Body user={user} role={role} /></TherapistPageShell>
  }
  return (
    <div className="page-with-sidebar admin-page-shell">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={open} onClose={() => setOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content admin-page-content">
        <button className="mobile-menu-toggle" onClick={() => setOpen(true)} aria-label="Open menu">☰</button>
        <div className="page-header admin-page-header">
          <div><h1>Help &amp; Support</h1><p>{cfg.subtitle}</p></div>
          <div className="admin-header-right">
            <span className="admin-header-extras"><SyncStatus /></span>
            <NotificationBell email={user?.email} />
            <div className="admin-header-badge"><img src={user?.avatar || '/therapy-pro-logo.png'} alt="" /><span>{user?.name || 'Patient'}</span></div>
          </div>
        </div>
        <div className="admin-content-container"><Body user={user} role={role} /></div>
      </main>
    </div>
  )
}
