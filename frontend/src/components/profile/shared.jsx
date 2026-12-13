// The parts every "My Profile" page shares (Owner, Manager, Therapist, Patient): hero, avatar, info rows,
// the Edit profile modal and the Account and security card.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Check, Clock, Info, KeyRound, Pencil, ShieldCheck, Trash2, Upload, X } from 'lucide-react'
import useDialogA11y from '../payments/useDialogA11y'
import { authFetch, getSessionToken } from '../../utils/session'
import { sha256Hex } from '../../utils/hash'
import { initialsAvatar, initialsOf } from '../../utils/initialsAvatar'
import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE, isEmail, validateProfile } from '../../../api/_lib/profileRules'
import './profile.css'

export const TZ = 'Asia/Manila'
const dayKey = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ })
export function whenSignedIn(d, now = new Date()) {
  if (!d) return 'Not recorded'
  const time = new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
  if (dayKey(d) === dayKey(now)) return `Today, ${time}`
  if (dayKey(d) === dayKey(now.getTime() - 86400000)) return `Yesterday, ${time}`
  return `${new Date(d).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`
}
export function passwordAge(d, now = Date.now()) {
  if (!d) return 'No change recorded'
  const days = Math.floor((now - new Date(d).getTime()) / 86400000)
  return days <= 0 ? 'Changed today' : `Changed ${days} ${days === 1 ? 'day' : 'days'} ago`
}
export const titleCase = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1)
export const longDate = (d, timeZone = TZ) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone, month: 'long', day: 'numeric', year: 'numeric' }) : '')

export const Avatar = ({ name, photo, size = '' }) => {
  const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [photo]) // a new photo gets a fresh try
  return photo && !broken ? <img className={`pf-avatar ${size}`} src={photo} alt="" onError={() => setBroken(true)} /> : <span className={`pf-avatar ${size}`} aria-hidden="true">{initialsOf(name)}</span>
}
export const Row = ({ icon: Icon, label, children, note, action }) => (
  <li className="pf-row">
    <span className="pf-ico"><Icon size={19} aria-hidden="true" /></span>
    <div><small>{label}</small><strong>{children || 'Not set'}</strong>{note && <em>{note}</em>}</div>
    {action}
  </li>
)
export const Chip = ({ tone = '', icon: Icon, children }) => <span className={`pf-chip ${tone}`}>{Icon && <Icon size={13} aria-hidden="true" />}{children}</span>

export function Dialog({ title, onClose, locked, footer, children }) {
  const ref = useDialogA11y({ onEscape: onClose, locked })
  return createPortal(
    <div className="pf-backdrop">
      <div ref={ref} className="pf-modal" role="dialog" aria-modal="true" aria-labelledby="pf-dialog-title" tabIndex={-1}>
        <header><h2 id="pf-dialog-title">{title}</h2><button type="button" className="pf-x" onClick={onClose} disabled={locked} aria-label="Close"><X size={18} aria-hidden="true" /></button></header>
        <div className="pf-modal-body">{children}</div>
        <footer>{footer}</footer>
      </div>
    </div>,
    document.body,
  )
}

export function Field({ id, label, error, hint, area, locked, ...props }) {
  const Tag = area ? 'textarea' : 'input'
  return (
    <div className="pf-field">
      <label htmlFor={id}>{label}{locked && <span className="pf-lockmark"> (locked)</span>}</label>
      <Tag id={id} aria-invalid={Boolean(error)} aria-describedby={error || hint ? `${id}-note` : undefined} disabled={locked || undefined} {...props} />
      {error ? <p id={`${id}-note`} className="pf-warn" role="alert">{error}</p> : hint ? <p id={`${id}-note`} className="pf-hint">{hint}</p> : null}
    </div>
  )
}
export const Counter = ({ value, max }) => <p className={`pf-count${value.length > max ? ' over' : ''}`} aria-live="polite">{value.length} / {max}</p>

// Loads the signed-in person's profile and keeps the sidebar and header in step with it.
export function useProfile(onUpdateUser) {
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const update = useRef(onUpdateUser)
  update.current = onUpdateUser
  const load = useCallback(async () => {
    setError('')
    try {
      const { profile: p } = await authFetch('/api/profile')
      setProfile(p)
      // accountEmail: the server's address (it changes once a new one is confirmed).
      update.current?.({ name: p.name, avatar: p.photoUrl || initialsAvatar(p.name), accountEmail: p.email })
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t) }, [toast])
  return { profile, error, load, toast, setToast }
}

export function Hero({ profile, subtitle, chips, stats, onEdit }) {
  const since = profile.createdAt && `Member since ${new Date(profile.createdAt).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', year: 'numeric' })} · `
  const status = String(profile.status || '')
  const active = status.toLowerCase() === 'active'
  return (
    <section className="pf-card pf-hero">
      <div className="pf-photo-wrap">
        <Avatar name={profile.name} photo={profile.photoUrl} />
        <button type="button" className="pf-cam" onClick={onEdit} aria-label="Change profile photo"><Camera size={17} aria-hidden="true" /></button>
      </div>
      <div className="pf-who">
        <h2>{profile.name}</h2>
        <p>{subtitle}</p>
        <div className="pf-chips">
          {chips?.({ statusChip: <Chip tone={active ? 'ok' : 'warn'} icon={active ? Check : undefined}>{titleCase(status)}</Chip> })}
          <Chip tone={profile.isVerified ? 'ok' : 'warn'} icon={ShieldCheck}>{profile.isVerified ? 'Email verified' : 'Email not verified'}</Chip>
        </div>
        <p className="pf-since">{since}Last login {whenSignedIn(profile.lastLogin).replace(/^(Today|Yesterday|Not)/, (m) => m.toLowerCase())}</p>
      </div>
      <div className="pf-side">
        <button type="button" className="pf-btn primary" onClick={onEdit}><Pencil size={16} aria-hidden="true" /> Edit profile</button>
        <dl className="pf-stats">
          {stats.map(([label, value], i) => <div key={label} className={['a', 'b', 'c', 'd'][i % 4]}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
    </section>
  )
}

export function SecurityCard({ profile, onPassword }) {
  return (
    <section className="pf-card" aria-label="Account and security">
      <h2>Account and security</h2>
      <ul>
        <Row icon={KeyRound} label="Password" note="Use a strong password you do not use elsewhere" action={<button type="button" className="pf-btn sm" onClick={onPassword}>Change password</button>}>{passwordAge(profile.passwordChangedAt)}</Row>
        <Row icon={Clock} label="Last sign in" note={TZ}>{whenSignedIn(profile.lastLogin)}</Row>
        <Row icon={ShieldCheck} label="Email" note={profile.pendingEmail ? `Waiting for you to confirm ${profile.pendingEmail}` : undefined}
          action={<Chip tone={profile.isVerified ? 'ok' : 'warn'} icon={profile.isVerified ? Check : undefined}>{profile.isVerified ? 'Verified' : 'Unverified'}</Chip>}>{profile.email}</Row>
      </ul>
    </section>
  )
}

// Cuts a centred square and scales it to at most 512 px before it is uploaded.
async function shrink(file) {
  if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error('Choose a JPG or PNG photo.')
  if (file.size > PHOTO_MAX_BYTES) throw new Error('Choose a photo up to 2 MB.')
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const out = Math.min(PHOTO_MAX_SIDE, side)
  const canvas = document.createElement('canvas')
  canvas.width = out; canvas.height = out
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, out, out)
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, out, out)
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88))
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' })
}

// The shared Edit profile modal. `extra` holds the role's own starting values; `children` draws its fields.
export function EditModal({ profile, extra = {}, footnote, onClose, onSaved, onPartialSave, children }) {
  // `start` is what the database holds; it moves forward as each part of a save succeeds.
  const [start, setStart] = useState(() => ({ full_name: profile.name, phone: profile.phone || '', email: profile.email, ...extra }))
  const [form, setForm] = useState(start)
  const [errors, setErrors] = useState({})
  const [password, setPassword] = useState('')
  const [photo, setPhoto] = useState(null) // { file, url } | 'remove' | null
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef(null)
  const emailChanged = form.email.trim().toLowerCase() !== profile.email.toLowerCase()
  const shownPhoto = photo === 'remove' ? null : photo?.url || profile.photoUrl
  const set = (key) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, [key]: v })); setErrors((x) => ({ ...x, [key]: undefined })); setError('') }
  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url) }, [photo])

  const choose = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try { const small = await shrink(file); setPhoto({ file: small, url: URL.createObjectURL(small) }); setError('') } catch (err) { setError(err.message) }
  }

  const save = async (e) => {
    e.preventDefault()
    if (saving) return
    // Only what changed is checked and sent, so an older value in an untouched field never blocks a save.
    const changes = Object.fromEntries(Object.entries(form).filter(([k, v]) => k !== 'email' && v !== start[k]))
    const { fields } = validateProfile(changes, profile.role)
    if (emailChanged && !isEmail(form.email)) fields.email = 'Enter a valid email address.'
    if (emailChanged && !password) fields.password = 'Enter your password to change your email.'
    if (Object.keys(fields).length) { setErrors(fields); return }
    if (!Object.keys(changes).length && !photo && !emailChanged) { onClose(); return }
    setSaving(true); setError('')
    let savedSomething = false
    try {
      if (Object.keys(changes).length) {
        await authFetch('/api/profile', { method: 'PATCH', body: changes })
        setStart((s) => ({ ...s, ...changes })); savedSomething = true
      }
      if (photo === 'remove') { await authFetch('/api/profile/photo', { method: 'DELETE' }); setPhoto(null); savedSomething = true }
      else if (photo) {
        const data = new FormData()
        data.append('photo', photo.file)
        const res = await fetch('/api/profile/photo', { method: 'POST', headers: { Authorization: `Bearer ${getSessionToken()}` }, body: data })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.error || 'Could not save the photo.')
        setPhoto(null); savedSomething = true
      }
      let pending = null
      if (emailChanged) pending = (await authFetch('/api/profile/email-change', { method: 'POST', body: { email: form.email.trim(), passwordHash: await sha256Hex(password) } })).pendingEmail
      onSaved(pending ? `Saved. Check ${pending} to confirm your new email.` : 'Profile saved.')
    } catch (err) {
      if (err.fields) setErrors(err.fields)
      setError(savedSomething ? `Your other changes were saved. ${err.message}` : err.message)
      setSaving(false)
      if (savedSomething) onPartialSave()
    }
  }

  return (
    <Dialog title="Edit profile" onClose={onClose} locked={saving} footer={(
      <>
        <p className="pf-hint"><Info size={14} aria-hidden="true" /> {footnote}</p>
        <button type="button" className="pf-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="pf-form" className="pf-btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </>
    )}>
      <form id="pf-form" onSubmit={save} noValidate>
        <div className="pf-photo">
          <Avatar name={form.full_name} photo={shownPhoto} size="md" />
          <div>
            <strong>Profile photo</strong>
            <p className="pf-hint">JPG or PNG, up to 2 MB. Shown on your profile and in the sidebar.</p>
            <input ref={picker} type="file" accept="image/jpeg,image/png" hidden onChange={choose} />
            <button type="button" className="pf-btn sm" onClick={() => picker.current.click()} disabled={saving}><Upload size={15} aria-hidden="true" /> Upload photo</button>
            <button type="button" className="pf-btn sm" onClick={() => setPhoto(profile.photoUrl ? 'remove' : null)} disabled={saving || !shownPhoto}><Trash2 size={15} aria-hidden="true" /> Remove</button>
          </div>
        </div>
        <h3>Personal</h3>
        <div className="pf-two">
          <Field id="pf-name" label="Full name" value={form.full_name} onChange={set('full_name')} error={errors.full_name} maxLength={80} />
          <Field id="pf-phone" label="Phone number" type="tel" value={form.phone} onChange={set('phone')} error={errors.phone} placeholder="+63 9XX XXX XXXX" />
        </div>
        <Field id="pf-email" label="Email address" type="email" value={form.email} onChange={set('email')} error={errors.email}
          hint="Changing your email sends a verification link. You keep signing in with the current email until you confirm the new one." />
        {emailChanged && <Field id="pf-pass" label="Current password" type="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setErrors((x) => ({ ...x, password: undefined })) }} error={errors.password} />}
        {children?.({ form, set, errors })}
        {error && <p className="pf-warn" role="alert">{error}</p>}
      </form>
    </Dialog>
  )
}

export function PasswordModal({ email, onClose, onDone }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setError('') }
  const save = async (e) => {
    e.preventDefault()
    if (form.next.length < 8) return setError('Use at least 8 characters.')
    if (form.next !== form.confirm) return setError('The new passwords do not match.')
    setBusy(true)
    try {
      await authFetch('/api/auth/change-password', { method: 'POST', body: { email, currentPassword: await sha256Hex(form.current), newPassword: await sha256Hex(form.next) } })
      return onDone()
    } catch (err) { setError(err.message); return setBusy(false) }
  }
  return (
    <Dialog title="Change password" onClose={onClose} locked={busy} footer={(
      <>
        <button type="button" className="pf-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="pf-pass-form" className="pf-btn primary" disabled={busy || !form.current || !form.next || !form.confirm}>{busy ? 'Saving…' : 'Change password'}</button>
      </>
    )}>
      <form id="pf-pass-form" onSubmit={save}>
        <Field id="pf-cur" label="Current password" type="password" autoComplete="current-password" value={form.current} onChange={set('current')} />
        <Field id="pf-new" label="New password" type="password" autoComplete="new-password" value={form.next} onChange={set('next')} />
        <Field id="pf-rep" label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
        {error && <p className="pf-warn" role="alert">{error}</p>}
      </form>
    </Dialog>
  )
}

// Loading / error frame around a profile page's content.
export function ProfileFrame({ state, children }) {
  const { profile, error, load, toast } = state
  return (
    <>
      <div className="pf">
        {error && <div className="pf-card pf-error" role="alert"><span>{error}</span><button type="button" className="pf-btn sm" onClick={load}>Try again</button></div>}
        {profile ? children(profile) : !error && <div aria-busy="true" aria-label="Loading" className="pf-card pf-skel" />}
      </div>
      {toast && <div className="pf-toast" role="status">{toast}</div>}
    </>
  )
}
