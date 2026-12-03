// The first-visit parts of Patient Home: the checklist, the all-done cheer and the Home therapy box.
import { useNavigate } from 'react-router-dom'
import { Calendar, Check, Gamepad2, Info, Play, User } from 'lucide-react'
import { Chip, Dialog } from '../../components/profile/shared'

const STEPS = {
  book: { icon: Calendar, text: 'Choose a day and time with your therapist. The clinic checks your payment, then your therapist confirms.', button: 'Book a session', to: '/appointments' },
  game: { icon: Gamepad2, text: 'Earn XP and start your streak. It takes about 5 minutes.', button: 'Play a game', to: '/patient/gamified-activities' },
  profile: { icon: User, text: 'Add a phone number and a short note about yourself so your therapist knows you better.', button: 'Open profile', to: '/patient/profile' },
}

export default function GettingStarted({ steps }) {
  const navigate = useNavigate()
  const next = steps.find((s) => !s.done)?.key // only the next unfinished step gets the main button
  return (
    <section className="pf-card ph-start" aria-label="Getting started">
      <h2>Getting started</h2>
      <p className="pf-hint">Finish these to unlock your full home page</p>
      <ol>
        {steps.map((s, i) => {
          const { icon: Icon, text, button, to } = STEPS[s.key]
          return (
            <li key={s.key} className={`ph-step${s.done ? ' done' : s.key === next ? ' next' : ''}`}>
              <span className="ph-num" aria-hidden="true">{s.done ? <Check size={18} /> : i + 1}</span>
              <span className="pf-ico"><Icon size={19} aria-hidden="true" /></span>
              <div><strong>{s.label}</strong><p>{text}</p></div>
              {s.done ? <Chip tone="ok" icon={Check}>Done</Chip> : <button type="button" className={`pf-btn${s.key === next ? ' primary' : ''}`} data-writes={s.key === 'profile' ? undefined : ''} onClick={() => navigate(to)}>{button}</button>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function Cheer({ xp, onClose }) {
  return (
    <Dialog title="You did it" onClose={onClose} footer={<button type="button" className="pf-btn primary" onClick={onClose}>Go to my home</button>}>
      <div className="ph-cheer" role="status">
        <img src="/pao-plush.png" alt="Pao cheering" />
        <strong>Great job! You finished every step.</strong>
        <Chip tone="xp">+{xp} XP</Chip>
      </div>
    </Dialog>
  )
}

export function HomeTherapy({ items, therapist, canPlay }) {
  const navigate = useNavigate()
  return (
    <section className="pf-card" aria-label="Home therapy">
      <h2>Home therapy</h2>
      {items.length ? (
        <ul className="ph-plan">
          {items.map((e) => (
            <li key={e.name}>
              <div><strong>{e.name}</strong>{e.due && <p>{e.due}</p>}</div>
              {canPlay && <button type="button" className="pf-btn sm" data-writes onClick={() => navigate('/patient/gamified-activities', { state: { play: e.game } })}><Play size={14} aria-hidden="true" /> Start</button>}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <ul className="ph-ghost" aria-hidden="true">{[0, 1, 2].map((n) => <li key={n}><i /><i /><span><i /><i /></span></li>)}</ul>
          <p className="pf-info"><Info size={15} aria-hidden="true" /> {therapist || 'Your therapist'} will send home exercises after your first session. You will get a notification.</p>
        </>
      )}
    </section>
  )
}
