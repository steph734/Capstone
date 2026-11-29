import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import './AcceptManagerInvitePage.css'

// /confirm-email?token=...  Opened from the email sent to the NEW address. Nothing changes until the button is pressed
// (so a mail scanner that opens the link cannot confirm it).
export default function ConfirmEmailPage() {
  const [params] = useSearchParams()
  const [state, setState] = useState({ status: 'ready', message: '' })
  const confirm = async () => {
    setState({ status: 'busy', message: '' })
    try {
      const res = await fetch(`/api/profile/email-confirm?token=${encodeURIComponent(params.get('token') || '')}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.')
      setState({ status: 'done', message: data.email })
    } catch (e) { setState({ status: 'failed', message: e.message }) }
  }
  return (
    <main className="ami-page">
      <div className="ami-card">
        <img src="/therapy-pro-logo.png" alt="TherapyPro" />
        {state.status === 'done' ? (
          <><h1>Email confirmed</h1><p>From now on, sign in with {state.message}.</p><Link className="ami-btn" to="/login">Go to sign in</Link></>
        ) : state.status === 'failed' ? (
          <><h1>We could not confirm it</h1><p role="alert">{state.message}</p><Link to="/login">Go to sign in</Link></>
        ) : (
          <><h1>Confirm your new email</h1><p>Press the button to start signing in with this address.</p><button type="button" className="ami-btn" onClick={confirm} disabled={state.status === 'busy'}>{state.status === 'busy' ? 'Confirming…' : 'Confirm my email'}</button></>
        )}
      </div>
    </main>
  )
}
