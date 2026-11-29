import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, Calendar, Lock, Mail, Pencil, Phone, Stethoscope, User, Users } from 'lucide-react'
import PatientSidebar from '../components/PatientSidebar'
import SyncStatus from '../offline/SyncStatus'
import NotificationBell from '../components/NotificationBell'
import { Chip, Counter, Dialog, EditModal, Field, Hero, PasswordModal, ProfileFrame, Row, SecurityCard, longDate, useProfile } from '../components/profile/shared'
import { initialsOf } from '../utils/initialsAvatar'
import { authFetch } from '../utils/session'
import { ABOUT_MAX } from '../../api/_lib/profileRules'
import './PageWithSidebar.css'
import './admin/AdminPages.css'

const THERAPY = { occupational: 'Occupational Therapy', speech: 'Speech Therapy', physical: 'Physical Therapy', cognitive: 'Cognitive Therapy', behavioral: 'Behavioral Therapy' }
const dayLabel = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : 'None booked')

function AboutModal({ about, onClose, onSaved }) {
  const [text, setText] = useState(about)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (text.trim().length > ABOUT_MAX) return setError(`Keep this to ${ABOUT_MAX} characters.`)
    setBusy(true)
    try { await authFetch('/api/profile', { method: 'PATCH', body: { about: text } }); return onSaved() } catch (e) { setError(e.fields?.about || e.message); return setBusy(false) }
  }
  return (
    <Dialog title="About me" onClose={onClose} locked={busy} footer={(
      <>
        <p className="pf-hint">Your therapist can see these changes.</p>
        <button type="button" className="pf-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="pf-btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save note'}</button>
      </>
    )}>
      <Field id="pf-note" label="A short note about yourself" area rows={5} value={text} onChange={(e) => { setText(e.target.value); setError('') }} error={error} />
      <Counter value={text} max={ABOUT_MAX} />
    </Dialog>
  )
}

function PatientEdit({ profile, ...props }) {
  const r = profile.patient
  const extra = { about: profile.about || '', ...(r ? { date_of_birth: r.birthDate || '', school: r.school || '' } : {}) }
  return (
    <EditModal profile={profile} extra={extra} footnote="Your therapist can see these changes." {...props}>
      {({ form, set, errors }) => (
        <>
          {r && (
            <div className="pf-two">
              <Field id="pf-dob" label="Date of birth" type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={form.date_of_birth} onChange={set('date_of_birth')} error={errors.date_of_birth} hint={r.isSelf ? undefined : `For the patient ${r.recordName}`} />
              <Field id="pf-school" label="School" value={form.school} onChange={set('school')} error={errors.school} maxLength={120} />
            </div>
          )}
          <Field id="pf-about" label="About me" area rows={4} value={form.about} onChange={set('about')} error={errors.about} />
          <Counter value={form.about} max={ABOUT_MAX} />
          <p className="pf-info"><Lock size={15} aria-hidden="true" /> Diagnosis, therapist and guardian details are set by your clinic. Ask your therapist if something needs to change.</p>
        </>
      )}
    </EditModal>
  )
}

export default function PatientProfilePage({ user, onLogout, betaTier, onUpdateUser }) {
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const state = useProfile(onUpdateUser)
  const { profile: p, load, setToast } = state
  const [dialog, setDialog] = useState(null)
  const r = p?.patient
  const done = (message) => { setDialog(null); setToast(message); load() }
  // An adult with no guardian on file has no guardian card.
  const showGuardian = r && (r.guardian || r.age === null || r.age < 18)

  return (
    <div className="page-with-sidebar admin-page-shell">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content admin-page-content">
        <button className="mobile-menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        <div className="page-header admin-page-header">
          <div><h1>My Profile</h1><p>View and update your personal information</p></div>
          <div className="pf-chips-row"><SyncStatus /><NotificationBell email={user?.email} /><span className="pf-role">Patient</span></div>
        </div>
        <div className="content-container admin-content-container">
          <ProfileFrame state={state}>
            {() => (
              <>
                <Hero profile={p} onEdit={() => setDialog('edit')}
                  subtitle={`Patient${r?.therapy ? ` · ${THERAPY[r.therapy]}` : ''}`}
                  chips={() => <>{r?.diagnosis && <Chip>{r.diagnosis}</Chip>}{r && <Chip tone={r.active ? 'ok' : 'warn'}>{r.active ? 'Active patient' : 'Inactive patient'}</Chip>}</>}
                  stats={[['Sessions done', p.stats.sessionsDone], ['Exercises done', p.stats.exercisesDone], ['Progress', p.stats.progress === null ? '—' : `${p.stats.progress}%`], ['Next session', dayLabel(p.stats.nextSession)]]} />
                {!r && <p className="pf-card pf-error">No patient record is linked to your account yet. It is created with your first booking.</p>}
                {r && !r.isSelf && <p className="pf-info">The medical, school and guardian details below belong to the patient record of {r.recordName}.</p>}
                <div className="pf-grid">
                  <div className="pf-col">
                    <section className="pf-card" aria-label="Personal information">
                      <h2>Personal information</h2>
                      <ul>
                        <Row icon={User} label="Full name">{p.name}</Row>
                        <Row icon={Mail} label="Email address">{p.email}</Row>
                        <Row icon={Phone} label="Phone number">{p.phone}</Row>
                        <Row icon={Calendar} label="Date of birth" note={r?.age !== null && r?.age !== undefined ? `Age ${r.age}` : undefined}>{longDate(r?.birthDate && `${r.birthDate}T00:00:00Z`, 'UTC')}</Row>
                        <Row icon={BookOpen} label="School">{r?.school}</Row>
                      </ul>
                    </section>
                    <section className="pf-card" aria-label="About me">
                      <div className="pf-card-head"><h2>About me</h2><button type="button" className="pf-btn sm" onClick={() => setDialog('about')}><Pencil size={14} aria-hidden="true" /> {p.about ? 'Edit' : 'Add note'}</button></div>
                      <p className="pf-muted">{p.about || 'Add a short note about yourself, like what you enjoy or how you like to be helped in sessions.'}</p>
                    </section>
                  </div>
                  <div className="pf-col">
                    {r && (
                      <section className="pf-card" aria-label="Medical information">
                        <h2>Medical information</h2>
                        <ul>
                          <Row icon={Stethoscope} label="Diagnosis" action={<span className="pf-lock"><Lock size={13} aria-hidden="true" /> Set by therapist</span>}>{r.diagnosis}</Row>
                          <Row icon={Users} label="Assigned therapist" note={r.therapist?.specialization}
                            action={r.therapist ? <button type="button" className="pf-btn sm" onClick={() => navigate(`/messages?with=${r.therapist.id}`)}><Mail size={15} aria-hidden="true" /> Message</button> : null}>{r.therapist?.name || 'Not assigned yet'}</Row>
                          <Row icon={Calendar} label="Member since">{longDate(r.memberSince)}</Row>
                        </ul>
                      </section>
                    )}
                    {showGuardian && (
                      <section className="pf-card" aria-label="Guardian">
                        <h2>Guardian</h2>
                        {r.guardian ? (
                          <div className="pf-boss">
                            <span className="pf-boss-face" aria-hidden="true">{initialsOf(r.guardian.name)}</span>
                            <div><strong>{r.guardian.name}</strong><em>{[r.guardian.relationship, r.guardian.phone].filter(Boolean).join(' · ')}</em></div>
                            <Chip>Primary guardian</Chip>
                          </div>
                        ) : <p className="pf-muted">No guardian is on file.</p>}
                        <p className="pf-note">Your guardian receives appointment and payment updates. Ask the clinic to change guardian details.</p>
                      </section>
                    )}
                    <SecurityCard profile={p} onPassword={() => setDialog('password')} />
                  </div>
                </div>
              </>
            )}
          </ProfileFrame>
        </div>
      </main>
      {dialog === 'edit' && p && <PatientEdit profile={p} onClose={() => setDialog(null)} onPartialSave={load} onSaved={done} />}
      {dialog === 'about' && p && <AboutModal about={p.about || ''} onClose={() => setDialog(null)} onSaved={() => done('Note saved.')} />}
      {dialog === 'password' && p && <PasswordModal email={p.email} onClose={() => setDialog(null)} onDone={() => done('Password changed.')} />}
    </div>
  )
}
