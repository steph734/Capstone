import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { sha256Hex } from '../utils/hash'
import './ResetPassword.css'
import './AcceptManagerInvitePage.css'

const call = async (url, init) => {
  const res = await fetch(url, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, fields: data.fields })
  return data
}
const when = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

// /accept-manager-invite?token=...  The invited Manager chooses a name, username and password.
export default function AcceptManagerInvitePage() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [state, setState] = useState({ status: 'loading', info: null, error: '' })
  const [form, setForm] = useState({ full_name: '', username: '', password: '', confirm: '' })
  const [fields, setFields] = useState({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    call(`/api/manager-invite?token=${encodeURIComponent(token)}`)
      .then((info) => setState({ status: 'ready', info, error: '' }))
      .catch((e) => setState({ status: 'invalid', info: null, error: e.message }))
  }, [token])

  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setFields((x) => ({ ...x, [key]: undefined, form: undefined })) }
  const submit = async (e) => {
    e.preventDefault()
    const bad = {}
    if (form.password.length < 8) bad.password = 'Use at least 8 characters.'
    if (form.password !== form.confirm) bad.confirm = 'The passwords do not match.'
    if (Object.keys(bad).length) { setFields(bad); return }
    setBusy(true)
    try {
      await call('/api/manager-invite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, full_name: form.full_name, username: form.username, password: await sha256Hex(form.password) }) })
      setState((s) => ({ ...s, status: 'done' }))
    } catch (err) {
      if (err.status === 410) setState({ status: 'invalid', info: null, error: err.message })
      else setFields(err.fields || { form: err.message })
    } finally { setBusy(false) }
  }

  const input = (key, label, type = 'text', auto = 'off') => (
    <label className="ami-field">
      <span>{label}</span>
      <input type={type} value={form[key]} onChange={set(key)} autoComplete={auto} required aria-invalid={Boolean(fields[key])} />
      {fields[key] && <em role="alert">{fields[key]}</em>}
    </label>
  )

  return (
    <main className="ami-page">
      <div className="ami-card">
        <img src="/therapy-pro-logo.png" alt="TherapyPro" />
        {state.status === 'loading' && <p role="status">Checking your invite…</p>}
        {state.status === 'invalid' && (<><h1>Invite not available</h1><p role="alert">{state.error}</p><Link to="/login">Go to sign in</Link></>)}
        {state.status === 'done' && (<><h1>Your account is ready</h1><p>Sign in with {state.info.email} and your new password to manage {state.info.branchName}.</p><Link className="ami-btn" to="/login">Go to sign in</Link></>)}
        {state.status === 'ready' && (
          <form onSubmit={submit}>
            <h1>Manage {state.info.branchName}</h1>
            <p>For {state.info.email}. This link expires {when(state.info.expiresAt)}.</p>
            {input('full_name', 'Full name', 'text', 'name')}
            {input('username', 'Username', 'text', 'username')}
            {input('password', 'Password', 'password', 'new-password')}
            {input('confirm', 'Confirm password', 'password', 'new-password')}
            {fields.form && <p className="ami-error" role="alert">{fields.form}</p>}
            <button type="submit" className="ami-btn" disabled={busy}>{busy ? 'Creating your account…' : 'Create my account'}</button>
          </form>
        )}
      </div>
    </main>
  )
}
