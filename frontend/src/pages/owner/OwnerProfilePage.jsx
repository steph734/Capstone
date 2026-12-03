import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, FileText, Globe, Mail, MapPin, Phone, Star, Stamp, User } from 'lucide-react'
import OwnerPageShell from './OwnerPageShell'
import { Chip, Counter, EditModal, Field, Hero, PasswordModal, ProfileFrame, Row, SecurityCard, useProfile } from '../../components/profile/shared'
import { initialsOf as initials } from '../../utils/initialsAvatar'
import { ABOUT_MAX } from '../../../api/_lib/profileRules'

function OwnerEdit({ profile, ...props }) {
  const owner = profile.role === 'Owner'
  const biz = owner && profile.business.editable
  const extra = {
    ...(owner ? { about: profile.about || '' } : {}),
    ...(biz ? {
      business_name: profile.business.name, business_license: profile.business.license, address: profile.business.address,
      address_line1: profile.business.addressLine1 || '', address_line2: profile.business.addressLine2 || '',
      lat: profile.business.lat == null ? '' : String(profile.business.lat), lng: profile.business.lng == null ? '' : String(profile.business.lng),
    } : {}),
  }
  return (
    <EditModal profile={profile} extra={extra} footnote="Changes show for staff and patients right away." {...props}>
      {({ form, set, errors }) => owner && (
        <>
          <h3>Business</h3>
          {biz ? (
            <>
              <div className="pf-two">
                <Field id="pf-bname" label="Business name" value={form.business_name} onChange={set('business_name')} error={errors.business_name} />
                <Field id="pf-blic" label="Business license" value={form.business_license} onChange={set('business_license')} error={errors.business_license} />
              </div>
              <Field id="pf-addr" label="Address" value={form.address} onChange={set('address')} error={errors.address} />
              <h3>Clinic address for patients</h3>
              <p className="pf-hint">Shown on Patient Home (Your clinic), in appointment details and in confirmation emails. Filling these updates the Address above.</p>
              <Field id="pf-addr1" label="Address line 1" value={form.address_line1} onChange={set('address_line1')} error={errors.address_line1} />
              <Field id="pf-addr2" label="Address line 2 (city, ZIP, province)" value={form.address_line2} onChange={set('address_line2')} error={errors.address_line2} />
              <div className="pf-two">
                <Field id="pf-lat" label="Map pin latitude (optional)" inputMode="decimal" value={form.lat} onChange={set('lat')} error={errors.lat} />
                <Field id="pf-lng" label="Map pin longitude (optional)" inputMode="decimal" value={form.lng} onChange={set('lng')} error={errors.lng} />
              </div>
            </>
          ) : <p className="pf-warn">Your account is not linked to a main branch yet, so business details cannot be changed.</p>}
          <Field id="pf-about" label="About" area rows={4} value={form.about} onChange={set('about')} error={errors.about} />
          <Counter value={form.about} max={ABOUT_MAX} />
        </>
      )}
    </EditModal>
  )
}

export default function OwnerProfilePage({ user, onLogout, betaTier, onUpdateUser }) {
  const state = useProfile(onUpdateUser)
  const { profile: p, load, setToast } = state
  const [dialog, setDialog] = useState(null)
  const owner = (p?.role || user?.role) !== 'Manager'

  const security = p && <SecurityCard profile={p} onPassword={() => setDialog('password')} />
  const contact = p && (
    <section className="pf-card" aria-label="Contact information">
      <h2>Contact information</h2>
      <ul>
        <Row icon={User} label="Full name">{p.name}</Row>
        <Row icon={Mail} label="Email address">{p.email}</Row>
        <Row icon={Phone} label="Phone number">{p.phone}</Row>
        {owner && <Row icon={MapPin} label="Address">{p.business.address}</Row>}
      </ul>
    </section>
  )

  return (
    <OwnerPageShell bare user={user} onLogout={onLogout} betaTier={betaTier} title="My Profile" subtitle={`View and manage your ${owner ? 'clinic owner' : 'branch manager'} profile`}>
      <ProfileFrame state={state}>
        {() => (
          <>
            <Hero profile={p} subtitle={owner ? 'Clinic Owner & Director' : 'Branch Manager'} onEdit={() => setDialog('edit')}
              chips={({ statusChip }) => <>{owner ? p.mainBranch && <Chip icon={Star}>Owner of {p.mainBranch}</Chip> : p.branch && <Chip icon={Building2}>Manager of {p.branch.name}</Chip>}{statusChip}</>}
              stats={[['Staff', p.stats.staff], ['Patients', p.stats.patients], [p.stats.branches === 1 ? 'Branch' : 'Branches', p.stats.branches], ['Sessions this month', p.stats.sessionsThisMonth]]} />

            <div className="pf-grid">
              <div className="pf-col">
                {contact}
                {owner ? (
                  <section className="pf-card" aria-label="Business information">
                    <h2>Business information</h2>
                    <ul>
                      <Row icon={Stamp} label="Business name">{p.business.name}</Row>
                      <Row icon={FileText} label="Business license">{p.business.license}</Row>
                      <Row icon={Globe} label="Website">{p.business.website}</Row>
                    </ul>
                    <div className="pf-about"><small>About</small><p>{p.about || 'Nothing written yet.'}</p></div>
                  </section>
                ) : security}
              </div>
              <div className="pf-col">
                {owner ? (
                  <>
                    <section className="pf-card" aria-label="Your branches">
                      <div className="pf-card-head">
                        <div><h2>Your branches</h2><p className="pf-hint">Who runs each branch</p></div>
                        <Link className="pf-btn sm" to="/owner/branches">Manage branches</Link>
                      </div>
                      {!p.branches.length && <p className="pf-hint">No branches are linked to your account yet.</p>}
                      <ul>
                        {p.branches.map((b) => (
                          <li key={b.id} className="pf-row">
                            <span className="pf-ico"><Building2 size={19} aria-hidden="true" /></span>
                            <div>
                              <strong>{b.name}{b.isMain && <span className="pf-main">MAIN</span>}</strong>
                              {b.isMain ? <em>Owner · {b.owner}</em> : b.manager ? <em>Manager · {b.manager}</em> : <em className="warn">{b.invite ? `Invite pending · ${b.invite}` : 'No manager yet'}</em>}
                            </div>
                            <Chip tone={b.status === 'Active' ? 'ok' : 'warn'}>{b.status}</Chip>
                          </li>
                        ))}
                      </ul>
                    </section>
                    {security}
                  </>
                ) : (
                  <>
                    <section className="pf-card" aria-label="Your branch">
                      <h2>Your branch</h2>
                      {p.branch ? (
                        <ul>
                          <Row icon={Building2} label="Branch" action={<Chip tone={p.branch.status === 'Active' ? 'ok' : 'warn'}>{p.branch.status}</Chip>}>{p.branch.name}</Row>
                          <Row icon={MapPin} label="Address">{p.branch.address}</Row>
                          <Row icon={Phone} label="Contact number">{p.branch.phone}</Row>
                        </ul>
                      ) : <p className="pf-warn">You are not assigned to a branch. Ask the clinic Owner.</p>}
                    </section>
                    {p.reportsTo && (
                      <section className="pf-card" aria-label="Reports to">
                        <h2>Reports to</h2>
                        <div className="pf-boss">
                          <span className="pf-boss-face" aria-hidden="true">{initials(p.reportsTo.name)}</span>
                          <div><strong>{p.reportsTo.name}</strong><em>Owner · {p.reportsTo.branch}</em></div>
                          <a className="pf-btn sm" href={`mailto:${p.reportsTo.email}`}><Mail size={15} aria-hidden="true" /> Message</a>
                        </div>
                        {p.branch && <p className="pf-note">You manage {p.branch.name} only: its therapists, patients, appointments and payments. Branch settings and billing are handled by the Owner.</p>}
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </ProfileFrame>
      {dialog === 'edit' && p && <OwnerEdit profile={p} onClose={() => setDialog(null)} onPartialSave={load} onSaved={(message) => { setDialog(null); setToast(message); load() }} />}
      {dialog === 'password' && p && <PasswordModal email={p.email} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setToast('Password changed.'); load() }} />}
    </OwnerPageShell>
  )
}
