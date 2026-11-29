import { useState } from 'react'
import { Building2, Clock, FileText, Heart, Lock, Mail, Phone, Star, User } from 'lucide-react'
import TherapistPageShell from './TherapistPageShell'
import SyncStatus from '../../offline/SyncStatus'
import NotificationBell from '../../components/NotificationBell'
import { Chip, Counter, Dialog, EditModal, Field, Hero, PasswordModal, ProfileFrame, Row, SecurityCard, useProfile } from '../../components/profile/shared'
import { authFetch } from '../../utils/session'
import { formatClock } from '../../utils/availabilitySlots'
import { BIO_MAX } from '../../../api/_lib/profileRules'
import { DAYS, cleanAvailability } from '../../../api/_lib/weeklyHours'
import './TherapistMyProfile.css'

const HOURS = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`) // 06:00 to 22:00
const Locked = ({ children }) => <span className="pf-lock"><Lock size={13} aria-hidden="true" /> {children}</span>

function HoursModal({ availability, onClose, onSaved }) {
  const [days, setDays] = useState(() => DAYS.map((day) => availability.find((d) => d.day === day) || { day, start: '08:00', end: '17:00', off: ['Sat', 'Sun'].includes(day) }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (day, patch) => { setDays((all) => all.map((d) => (d.day === day ? { ...d, ...patch } : d))); setError('') }
  const save = async () => {
    const checked = cleanAvailability(days)
    if (checked.error) return setError(checked.error)
    setBusy(true)
    try { await authFetch('/api/profile', { method: 'PATCH', body: { availability: checked.value } }); return onSaved() } catch (e) { setError(e.fields?.availability || e.message); return setBusy(false) }
  }
  return (
    <Dialog title="Edit weekly hours" onClose={onClose} locked={busy} footer={(
      <>
        <p className="pf-hint">New bookings must fall inside these hours.</p>
        <button type="button" className="pf-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="pf-btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save hours'}</button>
      </>
    )}>
      <ul className="pf-hours">
        {days.map((d) => (
          <li key={d.day}>
            <b>{d.day}</b>
            <label><input type="checkbox" checked={!d.off} onChange={(e) => change(d.day, { off: !e.target.checked })} /> Available</label>
            <select aria-label={`${d.day} start`} value={d.start} disabled={d.off} onChange={(e) => change(d.day, { start: e.target.value })}>{HOURS.map((h) => <option key={h} value={h}>{formatClock(h)}</option>)}</select>
            <select aria-label={`${d.day} end`} value={d.end} disabled={d.off} onChange={(e) => change(d.day, { end: e.target.value })}>{HOURS.map((h) => <option key={h} value={h}>{formatClock(h)}</option>)}</select>
          </li>
        ))}
      </ul>
      {error && <p className="pf-warn" role="alert">{error}</p>}
    </Dialog>
  )
}

function TherapistEdit({ profile, ...props }) {
  const t = profile.therapist
  const extra = t ? { specialization: t.specialization, years_of_experience: t.years === null ? '' : String(t.years), bio: t.bio } : {}
  return (
    <EditModal profile={profile} extra={extra} footnote="Changes show for patients right away." {...props}>
      {({ form, set, errors }) => (t ? (
        <>
          <h3>Professional</h3>
          <div className="pf-two">
            <Field id="pf-spec" label="Specialization" value={form.specialization} onChange={set('specialization')} error={errors.specialization} maxLength={80} />
            <Field id="pf-years" label="Years of experience" type="number" min="0" max="60" step="1" value={form.years_of_experience} onChange={set('years_of_experience')} error={errors.years_of_experience} />
            <Field id="pf-lic" label="License number" locked value={t.license} readOnly hint="Verified by the clinic. Ask your Owner to change it." />
            <Field id="pf-branch" label="Clinic / branch" locked value={t.branch || ''} readOnly hint="Assigned by your Owner." />
          </div>
          <Field id="pf-bio" label="Professional bio" area rows={4} value={form.bio} onChange={set('bio')} error={errors.bio} />
          <Counter value={form.bio} max={BIO_MAX} />
        </>
      ) : <p className="pf-warn">Your staff record is not set up yet. Ask your Owner.</p>)}
    </EditModal>
  )
}

export default function TherapistProfilePage({ user, onLogout, menuItems, onUpdateUser }) {
  const state = useProfile(onUpdateUser)
  const { profile: p, load, setToast } = state
  const [dialog, setDialog] = useState(null)
  const t = p?.therapist
  const done = (message) => { setDialog(null); setToast(message); load() }

  const header = (
    <div className="pf-chips-row">
      {t?.branch && <span className="pf-branch-chip"><Building2 size={18} aria-hidden="true" /><span><small>Your branch</small><strong>{t.branch}</strong></span><Lock size={14} aria-label="Assigned by your Owner" /></span>}
      <SyncStatus />
      <NotificationBell email={user?.email} />
      <span className="pf-role">Therapist</span>
    </div>
  )

  return (
    <TherapistPageShell user={user} onLogout={onLogout} title="My Profile" subtitle="View and manage your professional profile" menuItems={menuItems} headerRight={header} bare>
      <ProfileFrame state={state}>
        {() => (
          <>
            <Hero profile={p} onEdit={() => setDialog('edit')}
              subtitle={t?.position ? `Licensed ${t.position}` : 'Therapist'}
              chips={({ statusChip }) => <>{t?.specialization && <Chip>{t.specialization}</Chip>}{p.stats.rating !== null && <Chip tone="warn" icon={Star}>{p.stats.rating} rating</Chip>}{statusChip}</>}
              stats={[['Patients', p.stats.patients], ['Sessions this month', p.stats.sessionsThisMonth], ['Years experience', p.stats.years ?? '—'], ...(p.stats.rating !== null ? [['Avg rating', p.stats.rating]] : [])]} />
            {!t && <p className="pf-card pf-error">Your staff record is not set up yet, so professional details are not available. Ask your Owner.</p>}
            <div className="pf-grid">
              <div className="pf-col">
                <section className="pf-card" aria-label="Contact information">
                  <h2>Contact information</h2>
                  <ul>
                    <Row icon={User} label="Full name">{p.name}</Row>
                    <Row icon={Mail} label="Email address">{p.email}</Row>
                    <Row icon={Phone} label="Phone number">{p.phone}</Row>
                    <Row icon={Building2} label="Clinic / branch" note="Assigned by your Owner" action={<Locked>Set by Owner</Locked>}>{t?.branch}</Row>
                  </ul>
                </section>
                {t && (
                  <section className="pf-card" aria-label="Professional information">
                    <h2>Professional information</h2>
                    <ul>
                      <Row icon={Heart} label="Specialization">{t.specialization}</Row>
                      <Row icon={FileText} label="License number" action={t.license ? <Locked>Verified by clinic</Locked> : null}>{t.license}</Row>
                      <Row icon={Clock} label="Years of experience">{t.years === null ? '' : `${t.years} ${t.years === 1 ? 'year' : 'years'}`}</Row>
                    </ul>
                    <div className="pf-about"><small>Professional bio</small><p>{t.bio || 'Nothing written yet.'}</p></div>
                  </section>
                )}
              </div>
              <div className="pf-col">
                {t && (
                  <section className="pf-card" aria-label="Weekly availability">
                    <div className="pf-card-head">
                      <div><h2>Weekly availability</h2><p className="pf-hint">{t.availability.length ? 'Patients can only book inside these hours' : 'No weekly hours set, so bookings are not limited yet'}</p></div>
                      <button type="button" className="pf-btn sm" onClick={() => setDialog('hours')}>Edit hours</button>
                    </div>
                    <ul className="pf-week">
                      {DAYS.map((day) => {
                        const d = t.availability.find((x) => x.day === day)
                        const open = d && !d.off
                        return (
                          <li key={day} className={open ? '' : 'off'}>
                            <b>{day}</b>
                            <span>{!d ? 'Not set' : open ? `${formatClock(d.start)} - ${formatClock(d.end)}` : 'Off'}</span>
                            {d && <Chip tone={open ? 'ok' : ''}>{open ? 'Available' : 'Off'}</Chip>}
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                )}
                <SecurityCard profile={p} onPassword={() => setDialog('password')} />
              </div>
            </div>
          </>
        )}
      </ProfileFrame>
      {dialog === 'edit' && p && <TherapistEdit profile={p} onClose={() => setDialog(null)} onPartialSave={load} onSaved={done} />}
      {dialog === 'hours' && t && <HoursModal availability={t.availability} onClose={() => setDialog(null)} onSaved={() => done('Weekly hours saved.')} />}
      {dialog === 'password' && p && <PasswordModal email={p.email} onClose={() => setDialog(null)} onDone={() => done('Password changed.')} />}
    </TherapistPageShell>
  )
}
