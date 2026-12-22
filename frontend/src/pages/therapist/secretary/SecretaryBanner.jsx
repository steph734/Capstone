import { ShieldCheck } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import useSecretary from '../../../hooks/useSecretary'
import './secretary.css'

// "You are the secretary for Bangkal Main" (mockup 527). Shown to the secretary only; the server decides who that is.
export default function SecretaryBanner({ user }) {
  const s = useSecretary(user?.role)
  const navigate = useNavigate()
  if (!s?.isSecretary) return null
  const when = s.assignedAt ? new Date(s.assignedAt).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' }) : ''
  return (
    <section className="spy-banner" aria-label="Branch secretary">
      <span className="spy-tile"><ShieldCheck size={22} aria-hidden="true" /></span>
      <div>
        <strong>You are the secretary for {s.branchName}</strong>
        <span className="t">Assigned by {s.assignedByName}{when ? ` on ${when}` : ''}. You confirm that parents paid the right amount. {s.waiting} {s.waiting === 1 ? 'payment is' : 'payments are'} waiting for your check.</span>
      </div>
      <button type="button" className="spy-btn primary" onClick={() => navigate('/therapist/payments')}>Review payments</button>
    </section>
  )
}
