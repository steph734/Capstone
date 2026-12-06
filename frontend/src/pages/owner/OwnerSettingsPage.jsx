import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import OwnerPageShell from './OwnerPageShell'
import { getOwnerMenuItems } from './ownerSidebarConfig'
import {
  loadAccessibilityPrefs,
  saveAccessibilityPrefs,
  applyAccessibilityPrefs,
} from '../../utils/accessibilityPrefs'
import { logActivity } from '../../utils/auditLog'
import { getLocalPassword, savePasswordReset } from '../../utils/passwordResets'
import { sha256Hex } from '../../utils/hash'
import { authFetch } from '../../utils/session'
import '../SettingsPage.css'

const humanize = (key) =>
  key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())

const SETTINGS_KEY = 'therapypro_owner_settings'

const DEFAULT_SETTINGS = {
  notifications: {
    newBookings: true,
    paymentsReceived: true,
    staffAttendance: true,
    billingReminders: true,
  },
  privacy: {
    showProfileToStaff: true,
    shareAnalyticsWithManagers: true,
  },
  security: {
    loginAlerts: true,
  },
}

function loadSettings() {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY)
    if (saved) {
      const parsed = JSON.parse(saved)
      return {
        notifications: { ...DEFAULT_SETTINGS.notifications, ...parsed.notifications },
        privacy: { ...DEFAULT_SETTINGS.privacy, ...parsed.privacy },
        security: { ...DEFAULT_SETTINGS.security, ...parsed.security },
      }
    }
  } catch {
    // ignore malformed storage
  }
  return DEFAULT_SETTINGS
}

const TEXT_SIZES = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'extra-large', label: 'Extra Large' },
]

function BellIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
}
function ShieldIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" /></svg>
}
function EyeIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>
}
function LockIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
}
function UserIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>
}
function CheckIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12" /></svg>
}

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`settings-toggle ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="settings-toggle-knob" />
    </button>
  )
}

function ToggleRow({ label, description, checked, onChange }) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        {description && <span className="settings-row-desc">{description}</span>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  )
}

function SettingsSection({ icon, title, description, children }) {
  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <div className="settings-section-icon">{icon}</div>
        <div>
          <h2 className="settings-section-title">{title}</h2>
          {description && <p className="settings-section-desc">{description}</p>}
        </div>
      </div>
      <div className="settings-section-body">{children}</div>
    </section>
  )
}

export default function OwnerSettingsPage({ user, onLogout, betaTier }) {
  const navigate = useNavigate()
  const [settings, setSettings] = useState(loadSettings)
  const [accessibility, setAccessibility] = useState(loadAccessibilityPrefs)
  const [toast, setToast] = useState('')
  // Clinic setting: may a therapist put clinical text in an email to a guardian? Off by default (the secure link is always allowed).
  const [clinicalEmail, setClinicalEmail] = useState(null)
  useEffect(() => { authFetch('/api/owner/note-sharing').then((d) => setClinicalEmail(d.allowClinicalEmail)).catch(() => {}) }, [])
  const saveClinicalEmail = async (v) => {
    const before = clinicalEmail
    setClinicalEmail(v)
    try { await authFetch('/api/owner/note-sharing', { method: 'PATCH', body: { allowClinicalEmail: v } }); showToast(v ? 'Therapists can now send note text by email.' : 'Note text is no longer sent by email. Secure links only.') } catch (err) { setClinicalEmail(before); showToast(err.message || 'Could not save that setting.') }
  }

  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' })
  const [passwordError, setPasswordError] = useState('')
  const [passwordSubmitting, setPasswordSubmitting] = useState(false)

  const showToast = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(''), 2200)
  }

  const logSettingsChange = (actionIcon, action, description) => {
    logActivity({
      role: 'Owner',
      user: user?.name || 'Owner',
      email: user?.email || '—',
      actionIcon,
      action,
      description,
      entity: 'Settings',
      status: 'Success',
    })
  }

  const persistSettings = (next, changeLabel) => {
    setSettings(next)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
    showToast('Saved')
    if (changeLabel) logSettingsChange('🔔', 'Settings', changeLabel)
  }

  const updateNotification = (key, value) => {
    persistSettings(
      { ...settings, notifications: { ...settings.notifications, [key]: value } },
      `${value ? 'Enabled' : 'Disabled'} ${humanize(key)} notification`
    )
  }
  const updatePrivacy = (key, value) => {
    persistSettings(
      { ...settings, privacy: { ...settings.privacy, [key]: value } },
      `${value ? 'Enabled' : 'Disabled'} ${humanize(key)} privacy setting`
    )
  }
  const updateSecurity = (key, value) => {
    persistSettings(
      { ...settings, security: { ...settings.security, [key]: value } },
      `${value ? 'Enabled' : 'Disabled'} ${humanize(key)}`
    )
  }

  const updateAccessibility = (patch) => {
    const next = { ...accessibility, ...patch }
    setAccessibility(next)
    saveAccessibilityPrefs(next)
    applyAccessibilityPrefs(next)
    showToast('Saved')
    const [key, value] = Object.entries(patch)[0] || []
    if (key) logSettingsChange('♿', 'Accessibility', `Updated ${humanize(key)} to ${value}`)
  }

  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    setPasswordError('')
    if (!passwordForm.current.trim()) {
      setPasswordError('Please enter your current password.')
      return
    }
    if (passwordForm.next.length < 8) {
      setPasswordError('New password must be at least 8 characters.')
      return
    }
    if (passwordForm.next !== passwordForm.confirm) {
      setPasswordError('New passwords do not match.')
      return
    }
    if (passwordForm.current === passwordForm.next) {
      setPasswordError('New password must be different from your current password.')
      return
    }

    setPasswordSubmitting(true)
    try {
      // Hashed client-side — must match the hashing used at login (App.jsx)
      // so the backend's bcrypt compare/re-hash keeps working afterward.
      const currentHash = await sha256Hex(passwordForm.current)
      const nextHash = await sha256Hex(passwordForm.next)
      let verifiedByServer = false

      try {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: user?.email, currentPassword: currentHash, newPassword: nextHash }),
        })
        if (res.status === 401) {
          setPasswordError('Current password is incorrect.')
          return
        }
        if (res.ok) {
          verifiedByServer = true
        } else if (res.status !== 404) {
          const data = await res.json().catch(() => ({}))
          setPasswordError(data.error || 'Could not update your password.')
          return
        }
        // 404 means this email has no MongoDB account — fall back to the
        // local (demo account) check below.
      } catch {
        // API unreachable (offline, or plain `npm run dev`) — fall back too.
      }

      if (!verifiedByServer) {
        const localCurrent = getLocalPassword(user)
        if (!localCurrent || passwordForm.current !== localCurrent) {
          setPasswordError('Current password is incorrect.')
          return
        }
      }

      // Keep this device's local login check in sync too — harmless for a
      // real account (the DB is now the source of truth either way) and
      // required for a demo account (which has no DB record at all).
      savePasswordReset(user?.email, passwordForm.next)
      setPasswordForm({ current: '', next: '', confirm: '' })
      showToast('Password updated')
      logSettingsChange('🔑', 'Security', 'Changed account password')
    } finally {
      setPasswordSubmitting(false)
    }
  }

  return (
    <OwnerPageShell
      user={user}
      onLogout={onLogout}
      title="Settings"
      subtitle="Manage your account, notifications, and practice preferences"
      icon="⚙️"
      menuItems={getOwnerMenuItems(betaTier)}
    >
      <div className="settings-container">
        <SettingsSection icon={<UserIcon />} title="My Account" description="Your name, photo, and owner profile">
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">{user?.name || 'Owner Profile'}</span>
              <span className="settings-row-desc">Update your photo, name, and contact details</span>
            </div>
            <button className="settings-link-btn" onClick={() => navigate('/owner/profile')}>View Profile</button>
          </div>
        </SettingsSection>

        {clinicalEmail !== null && (
          <SettingsSection icon={<ShieldIcon />} title="Note sharing" description="How therapists can email a shared session note to a guardian">
            <ToggleRow
              label="Allow clinical content in email"
              description="When off, therapists can only send a secure link that opens after sign in. We recommend keeping this off, because email is not a private channel."
              checked={clinicalEmail}
              onChange={saveClinicalEmail}
            />
          </SettingsSection>
        )}

        <SettingsSection icon={<BellIcon />} title="Notifications" description="Choose which practice activity you want to be alerted about">
          <ToggleRow
            label="New appointment bookings"
            description="When a patient books or reschedules a session"
            checked={settings.notifications.newBookings}
            onChange={(v) => updateNotification('newBookings', v)}
          />
          <ToggleRow
            label="Payments received"
            description="When a session payment is recorded"
            checked={settings.notifications.paymentsReceived}
            onChange={(v) => updateNotification('paymentsReceived', v)}
          />
          <ToggleRow
            label="Staff attendance alerts"
            description="When a therapist is marked late or absent"
            checked={settings.notifications.staffAttendance}
            onChange={(v) => updateNotification('staffAttendance', v)}
          />
          <ToggleRow
            label="Billing & subscription reminders"
            description="Upcoming invoices and plan renewal notices"
            checked={settings.notifications.billingReminders}
            onChange={(v) => updateNotification('billingReminders', v)}
          />
        </SettingsSection>

        <SettingsSection icon={<EyeIcon />} title="Privacy" description="Control who can see your information across the practice">
          <ToggleRow
            label="Show my profile to staff"
            description="Therapists and admins can view your basic owner info"
            checked={settings.privacy.showProfileToStaff}
            onChange={(v) => updatePrivacy('showProfileToStaff', v)}
          />
          <ToggleRow
            label="Share analytics with branch managers"
            description="Let branch managers see the Reports dashboards"
            checked={settings.privacy.shareAnalyticsWithManagers}
            onChange={(v) => updatePrivacy('shareAnalyticsWithManagers', v)}
          />
        </SettingsSection>

        <SettingsSection icon={<ShieldIcon />} title="Accessibility" description="Make the app easier to see and use">
          <div className="settings-row settings-row-column">
            <div className="settings-row-text">
              <span className="settings-row-label">Text size</span>
              <span className="settings-row-desc">Make text and buttons bigger</span>
            </div>
            <div className="text-size-picker">
              {TEXT_SIZES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`text-size-option ${accessibility.textSize === opt.value ? 'selected' : ''}`}
                  onClick={() => updateAccessibility({ textSize: opt.value })}
                  aria-pressed={accessibility.textSize === opt.value}
                >
                  <span style={{ fontSize: opt.value === 'normal' ? 14 : opt.value === 'large' ? 17 : 20 }}>Aa</span>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <ToggleRow
            label="Reduce motion"
            description="Turn off animations and transitions"
            checked={accessibility.reduceMotion}
            onChange={(v) => updateAccessibility({ reduceMotion: v })}
          />
          <ToggleRow
            label="High contrast"
            description="Make colors and borders stand out more"
            checked={accessibility.highContrast}
            onChange={(v) => updateAccessibility({ highContrast: v })}
          />
        </SettingsSection>

        <SettingsSection icon={<LockIcon />} title="Security" description="Keep your account safe">
          <ToggleRow
            label="Login alerts"
            description="Tell me if someone signs in from a new device"
            checked={settings.security.loginAlerts}
            onChange={(v) => updateSecurity('loginAlerts', v)}
          />

          <form className="password-form" onSubmit={handlePasswordSubmit}>
            <p className="password-form-title">Change Password</p>
            <div className="password-form-grid">
              <label className="password-field">
                <span>Current password</span>
                <input
                  type="password"
                  value={passwordForm.current}
                  onChange={(e) => setPasswordForm((f) => ({ ...f, current: e.target.value }))}
                />
              </label>
              <label className="password-field">
                <span>New password</span>
                <input
                  type="password"
                  value={passwordForm.next}
                  onChange={(e) => setPasswordForm((f) => ({ ...f, next: e.target.value }))}
                />
              </label>
              <label className="password-field">
                <span>Confirm new password</span>
                <input
                  type="password"
                  value={passwordForm.confirm}
                  onChange={(e) => setPasswordForm((f) => ({ ...f, confirm: e.target.value }))}
                />
              </label>
            </div>
            {passwordError && <p className="password-form-error">{passwordError}</p>}
            <button type="submit" className="password-submit-btn" disabled={passwordSubmitting}>
              <CheckIcon /> {passwordSubmitting ? 'Updating…' : 'Update Password'}
            </button>
          </form>
        </SettingsSection>
      </div>

      {toast && <div className="settings-toast">{toast}</div>}
    </OwnerPageShell>
  )
}
