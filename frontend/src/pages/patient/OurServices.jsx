// "Our services" on Patient Home. The list comes from the server (the clinic's `services` collection, only services that
// have an active therapist), so the Owner can add or hide one later. Each card opens the booking page with that service
// already selected: /appointments/book?service=<slug>.
import { Link } from 'react-router-dom'
import { Activity, Brain, ChevronRight, Hand, MessageSquare, Stethoscope } from 'lucide-react'

// A soft tinted tile per service. A service the Owner adds later falls back to a neutral green tile.
const LOOK = {
  cognitive: { Icon: Brain, bg: '#EFEAFD', fg: '#6D4BEA' },
  'speech-language': { Icon: MessageSquare, bg: '#E6EDFC', fg: '#2458C5' },
  physical: { Icon: Activity, bg: '#DDF1E7', fg: '#12704A' },
  occupational: { Icon: Hand, bg: '#FFF1DD', fg: '#E0701A' },
}
const FALLBACK = { Icon: Stethoscope, bg: '#E6F2ED', fg: '#234B3F' }

export default function OurServices({ services, clinicName, yourPlan = [] }) {
  if (!Array.isArray(services) || !services.length) return null
  return (
    <section className="pf-card ph-services" aria-labelledby="ph-services-title">
      <h2 id="ph-services-title">Our services</h2>
      <p className="ph-services-sub">What {clinicName || 'your clinic'} offers. Choose one when you book.</p>
      <ul className="ph-svc-grid">
        {services.map((s) => {
          const { Icon, bg, fg } = LOOK[s.slug] || FALLBACK
          return (
            <li key={s.slug}>
              <Link className="ph-svc" to={`/appointments/book?service=${encodeURIComponent(s.slug)}`} aria-label={`Book ${s.name}`}>
                <span className="ph-svc-ico" style={{ background: bg, color: fg }}><Icon size={22} aria-hidden="true" /></span>
                <strong>{s.name}</strong>
                <span className="ph-svc-text">{s.description}</span>
                <span className="ph-svc-link">Book this <ChevronRight size={15} aria-hidden="true" />{yourPlan.includes(s.key) && <em>Your plan</em>}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
