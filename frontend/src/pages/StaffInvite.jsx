// /staff-invite?token=... : the one-time sign-in link a new hire gets from "Add New Staff".
// Exchanges the token for a session (POST /api/staff-invite/accept); the app then shows the setup modal.
// The token is used by a POST from this page, never by simply loading the URL, so mail scanners cannot use it up.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import '../components/TherapistSetupModal.css'

const TITLES = {
  INVITE_EXPIRED: 'This link expired',
  INVITE_USED: 'This link was already used',
  INVITE_REPLACED: 'A newer link was sent',
  INVITE_INVALID: 'This link is not valid',
}

export default function StaffInvite({ onSignedIn }) {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const navigate = useNavigate()
  const started = useRef(false)
  const [state, setState] = useState({ phase: 'loading' })
  const [asked, setAsked] = useState('')
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (started.current) return // single-use link: never post it twice (React StrictMode runs effects twice)
    started.current = true
    if (!token) { setState({ phase: 'error', code: 'INVITE_INVALID', message: 'The link is missing its code.' }); return }
    ;(async () => {
      try {
        const res = await fetch('/api/staff-invite/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.token && data.user) {
          onSignedIn(data.user, data.token)
          navigate('/', { replace: true })
          return
        }
        setState({ phase: 'error', code: data.code || 'INVITE_INVALID', message: data.error || 'This sign-in link is not valid.' })
      } catch {
        setState({ phase: 'error', code: 'NETWORK', message: 'Could not reach the server. Check your connection and reload this page.' })
      }
    })()
  }, [token]) // eslint-disable-line react-hooks/exhaustive-deps

  const askForNew = async () => {
    setAsking(true)
    try {
      const res = await fetch('/api/staff-invite/request-new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      const data = await res.json().catch(() => ({}))
      setAsked(res.ok ? data.message : data.error || 'Could not send the request. Please try again later.')
    } catch { setAsked('Could not reach the server. Please try again.') } finally { setAsking(false) }
  }

  const canAsk = ['INVITE_EXPIRED', 'INVITE_USED'].includes(state.code)
  return (
    <div className="tsm-backdrop">
      <div className="tsm-modal" style={{ maxWidth: 520 }}>
        <div className="tsm-body tsm-done">
          <img className="tsm-pao tsm-pao-big" src="/pao.png" alt="Pao the panda" />
          {state.phase === 'loading' ? (
            <h3>Signing you in…</h3>
          ) : (
            <>
              <h3>{TITLES[state.code] || 'Something went wrong'}</h3>
              <p>{state.code === 'INVITE_EXPIRED' ? 'Sign-in links work for 48 hours. Ask the clinic owner for a new one.' : state.message}</p>
              {asked ? <p className="tsm-chip" role="status">{asked}</p> : canAsk && (
                <button type="button" className="tsm-btn-primary" onClick={askForNew} disabled={asking}>{asking ? 'Sending…' : 'Ask the owner for a new link'}</button>
              )}
              <Link to="/login" className="tsm-btn-ghost" style={{ textDecoration: 'none', marginTop: 6 }}>Go to sign in</Link>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
