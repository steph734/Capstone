import { useState, useEffect } from 'react'
import OwnerPageShell from './OwnerPageShell'
import '../therapist/TherapistProfilePage.css'
import { loadMyProfile, writeLocalProfile } from '../../utils/myProfile'
import { authFetch } from '../../utils/session'
import { sha256Hex } from '../../utils/hash'

const DEFAULT_PROFILE = {
  name: 'Owner',
  title: 'Clinic Owner & Director',
  businessName: 'TherapyPro Clinic Network',
  businessLicense: 'BL-2020-00456',
  email: 'owner@gmail.com',
  phone: '+63 917 555 8888',
  address: 'TherapyPro Main Branch, BGC, Taguig',
  bio: 'Founded TherapyPro with a vision to make quality occupational therapy accessible to every family. Overseeing clinic operations, staff management, and patient care standards across multiple branches.',
  avatar: 'https://i.pravatar.cc/150?img=59',
}

const AVATAR_OPTIONS = [
  'https://i.pravatar.cc/150?img=59',
  'https://i.pravatar.cc/150?img=57',
  'https://i.pravatar.cc/150?img=60',
  'https://i.pravatar.cc/150?img=56',
]

// Shown until the saved profile arrives; the name and email always come from the signed-in account.
const startProfile = (user) => ({ ...DEFAULT_PROFILE, name: user?.name || DEFAULT_PROFILE.name, email: user?.email || DEFAULT_PROFILE.email, avatar: user?.avatar?.startsWith('http') ? user.avatar : DEFAULT_PROFILE.avatar })

function EditIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
}
function SaveIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"/></svg>
}
function CameraIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 15.2c1.77 0 3.2-1.43 3.2-3.2S13.77 8.8 12 8.8 8.8 10.23 8.8 12s1.43 3.2 3.2 3.2zM9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"/></svg>
}

function Field({ icon, label, value, editing, field, draft, onChange }) {
  return (
    <div className="trp-field-row">
      <div className="trp-field-icon">{icon}</div>
      <div className="trp-field-body">
        <span className="trp-field-lbl">{label}</span>
        {editing
          ? <input className="trp-field-input" value={draft[field]} onChange={e => onChange(field, e.target.value)} />
          : <span className="trp-field-val">{value}</span>}
      </div>
    </div>
  )
}

// This browser's copy (used when offline). The server already has the real one.
const saveLocalCopy = async (profile) => { writeLocalProfile(profile.email, profile) }

export default function OwnerProfilePage({ user, onLogout, menuItems, betaTier, onUpdateUser }) {
  const [profile, setProfile] = useState(() => startProfile(user))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(profile)
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('') // only asked when the email changes

  useEffect(() => {
    let live = true
    loadMyProfile(user?.email)
      .then((saved) => { if (live && saved) setProfile((p) => ({ ...p, ...saved })) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startEdit = () => { setDraft(profile); setPassword(''); setError(''); setEditing(true) }
  const emailChanged = editing && draft.email.trim().toLowerCase() !== String(profile.email).trim().toLowerCase()

  const handleSave = async () => {
    if (emailChanged && !password) { setError('Enter your password to change your sign-in email.'); return }
    setSaving(true); setError('')
    try {
      const body = { ...draft, ...(emailChanged ? { passwordHash: await sha256Hex(password) } : {}) }
      // The server decides: nothing changes on screen unless the database accepted it.
      const { profile: saved } = await authFetch('/api/me/profile', { method: 'PUT', body })
      const next = { ...draft, ...saved }
      delete next.passwordHash
      setProfile(next)
      if (emailChanged) onUpdateUser?.({ accountEmail: next.email })
      onUpdateUser?.({ name: next.name, avatar: next.avatar })
      await saveLocalCopy(next)
      setEditing(false); setPassword('')
      setToast(emailChanged ? `Saved. Sign in with ${next.email} from now on.` : 'Profile saved successfully!')
      setTimeout(() => setToast(''), 4000)
    } catch (e) {
      setError(e.message || 'Could not save your profile.')
    } finally { setSaving(false) }
  }

  const set = (field, val) => setDraft(prev => ({ ...prev, [field]: val }))
  const cycleAvatar = () => {
    const idx = AVATAR_OPTIONS.indexOf(draft.avatar)
    set('avatar', AVATAR_OPTIONS[(idx + 1) % AVATAR_OPTIONS.length])
  }

  const iconProps = { editing, draft, onChange: set }

  return (
    <OwnerPageShell user={user} onLogout={onLogout} title="My Profile" subtitle="View and manage your clinic owner profile" icon="👤" menuItems={menuItems} betaTier={betaTier}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

        {/* Header */}
        <div className="trp-header">
          <h1 className="trp-title">My Profile</h1>
          <div className="trp-header-actions">
            {editing ? (
              <>
                <button className="trp-cancel-btn" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
                <button className="trp-save-btn" onClick={handleSave} disabled={saving}><SaveIcon /> {saving ? 'Saving…' : 'Save Changes'}</button>
              </>
            ) : (
              <button className="trp-edit-btn" onClick={startEdit} disabled={loading}><EditIcon /> Edit Profile</button>
            )}
          </div>
        </div>

        {error && <p role="alert" style={{ margin: 0, padding: '12px 16px', borderRadius: 12, background: '#fdecea', color: '#8a1c13', fontWeight: 700, fontSize: 14 }}>{error}</p>}

        {/* Hero */}
        <div className="trp-hero">
          <div className="trp-avatar-wrap">
            <img className="trp-avatar" src={editing ? draft.avatar : profile.avatar} alt={profile.name} />
            {editing && <button className="trp-avatar-edit-btn" onClick={cycleAvatar}><CameraIcon /></button>}
          </div>
          <div className="trp-hero-body">
            {editing
              ? <input className="trp-name-field" value={draft.name} onChange={e => set('name', e.target.value)} />
              : <h2 className="trp-hero-name">{profile.name}</h2>}
            <p className="trp-hero-title">{profile.title}</p>
            <div className="trp-hero-badges">
              <span className="trp-badge trp-badge-teal">{profile.businessName}</span>
              <span className="trp-badge trp-badge-green">Active</span>
            </div>
            <div className="trp-hero-stats">
              <div className="trp-hero-stat"><span className="trp-hero-stat-num">5</span><span className="trp-hero-stat-lbl">Therapists</span></div>
              <div className="trp-hero-stat"><span className="trp-hero-stat-num">48</span><span className="trp-hero-stat-lbl">Patients</span></div>
              <div className="trp-hero-stat"><span className="trp-hero-stat-num">3</span><span className="trp-hero-stat-lbl">Branches</span></div>
            </div>
          </div>
        </div>

        {/* Stats strip */}
        <div className="trp-stats-strip">
          {[
            { icon: '👨‍⚕️', num: '5', lbl: 'Therapists', cls: 'trp-stat-teal' },
            { icon: '👥', num: '48', lbl: 'Patients', cls: 'trp-stat-blue' },
            { icon: '🏢', num: '3', lbl: 'Branches', cls: 'trp-stat-purple' },
            { icon: '📅', num: '186', lbl: 'Sessions / Mo', cls: 'trp-stat-amber' },
          ].map(s => (
            <div key={s.lbl} className="trp-stat-card">
              <div className={`trp-stat-icon ${s.cls}`} style={{ fontSize: '20px' }}>{s.icon}</div>
              <span className="trp-stat-num">{s.num}</span>
              <span className="trp-stat-lbl">{s.lbl}</span>
            </div>
          ))}
        </div>

        {/* Grid */}
        <div className="trp-grid">
          <div className="trp-card">
            <h3 className="trp-card-title">Contact Information</h3>
            <div className="trp-field-list">
              <Field label="Full Name" value={profile.name} field="name" icon="👤" {...iconProps} />
              <Field label="Email Address" value={profile.email} field="email" icon="✉️" {...iconProps} />
              {emailChanged && (
                <div className="trp-field-row">
                  <div className="trp-field-icon">🔒</div>
                  <div className="trp-field-body">
                    <label className="trp-field-lbl" htmlFor="owner-pass">Current password (needed to change your sign-in email)</label>
                    <input id="owner-pass" className="trp-field-input" type="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} />
                  </div>
                </div>
              )}
              <Field label="Phone Number" value={profile.phone} field="phone" icon="📞" {...iconProps} />
              <Field label="Clinic Address" value={profile.address} field="address" icon="📍" {...iconProps} />
            </div>
          </div>

          <div className="trp-card">
            <h3 className="trp-card-title">Business Information</h3>
            <div className="trp-field-list">
              <Field label="Business Name" value={profile.businessName} field="businessName" icon="🏥" {...iconProps} />
              <Field label="Business License" value={profile.businessLicense} field="businessLicense" icon="📄" {...iconProps} />
              <div className="trp-field-row" style={{ alignItems: 'flex-start', paddingTop: '14px' }}>
                <div className="trp-field-icon" style={{ marginTop: '2px' }}>📝</div>
                <div className="trp-field-body">
                  <span className="trp-field-lbl">About</span>
                  {editing
                    ? <textarea className="trp-bio-field" value={draft.bio} onChange={e => set('bio', e.target.value)} rows={5} />
                    : <p className="trp-bio-text">{profile.bio}</p>}
                </div>
              </div>
            </div>
          </div>
        </div>

      </div>
      {toast && <div className="trp-toast" role="status">{toast}</div>}
    </OwnerPageShell>
  )
}
