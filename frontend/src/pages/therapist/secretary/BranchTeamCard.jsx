import { useEffect, useState } from 'react'
import { Mail } from 'lucide-react'
import useSecretary from '../../../hooks/useSecretary'
import { flowApi } from '../../../utils/bookingFlowApi'
import './secretary.css'

const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

// "Your branch" (mockup 531): who the other therapists can ask about a payment or a receipt.
export default function BranchTeamCard() {
  const [team, setTeam] = useState(null)
  const me = useSecretary('Therapist')
  useEffect(() => { let live = true; flowApi.branchTeam().then((d) => { if (live) setTeam(d) }).catch(() => {}); return () => { live = false } }, [])
  if (me?.isSecretary) return null // the secretary sees the banner instead
  if (!team || (!team.manager && !team.secretary)) return null
  const people = [team.manager, team.secretary].filter(Boolean)
  return (
    <section className="spy-team" aria-label="Your branch">
      <h3>Your branch{team.branchName ? ` · ${team.branchName}` : ''}</h3>
      <ul>
        {people.map((p) => (
          <li key={p.role}>
            <span className="spy-face" aria-hidden="true">{initials(p.name)}</span>
            <div><strong>{p.name}</strong><span className="role">{p.role}</span></div>
            {p.email && <a className="spy-btn sm" href={`mailto:${p.email}`}><Mail size={15} aria-hidden="true" /> Message</a>}
          </li>
        ))}
      </ul>
      {team.secretary && <p>Questions about a payment or a receipt? Ask the secretary, {team.secretary.name}.</p>}
    </section>
  )
}
