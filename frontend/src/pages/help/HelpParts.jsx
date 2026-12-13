import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, Mail, MessageSquare, Phone, Plus, Search, X } from 'lucide-react'
import useDialogA11y from '../../components/payments/useDialogA11y'
import { STATUS_CHIP } from './helpConfig'

export const askPao = () => { try { window.dispatchEvent(new Event('pao:open')) } catch { /* no window */ } }

export function StatusChip({ status }) {
  const c = STATUS_CHIP[status] || STATUS_CHIP.open
  return <span className={`hsup-chip ${c.tone}`}>{c.label}</span>
}

// The three cards on top of the list: Ask Pao, Send a ticket, Support status (reply time and online state come from settings).
export function TopCards({ cfg, support, onNew }) {
  const online = support?.online !== false
  const hours = support?.replyHours || 4
  return (
    <div className="hsup-top">
      <section className="hsup-ask" aria-label="Ask Pao">
        <img src="/pao.png" alt="" width="104" height="112" />
        <div>
          <h2>Need a quick answer? Ask Pao</h2>
          <p className="hsup-ask-text">{cfg.paoText}</p>
          <p className="hsup-ask-short">Support replies in about {hours} {hours === 1 ? 'hour' : 'hours'}.</p>
          <button type="button" className="hsup-btn dark" onClick={askPao}><MessageSquare size={17} aria-hidden="true" /> Chat with Pao</button>
        </div>
      </section>
      <button type="button" className="hsup-send" onClick={onNew}>
        <span className="hsup-send-plus" aria-hidden="true"><Plus size={24} /></span>
        <strong>Send a ticket</strong>
        <span>{cfg.ticketText}</span>
      </button>
      <section className="hsup-status" aria-label="Support status">
        <p className={`hsup-online${online ? '' : ' off'}`}><i aria-hidden="true" />{online ? 'Support is online' : 'Support is offline'}</p>
        {online ? (
          <>
            <strong>About {hours} {hours === 1 ? 'hour' : 'hours'}</strong>
            <span>usual reply time. You get a notification and an orange dot on Pao.</span>
          </>
        ) : <span className="hsup-off-text">Support is offline, we will reply when we are back.</span>}
      </section>
    </div>
  )
}

// A short how-to opened from "Popular topics", "Pao found related help" or the FAQ.
export function GuideDialog({ topic, onClose }) {
  const ref = useDialogA11y({ onEscape: onClose })
  return createPortal(
    <div className="hsup-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="hsup-dialog" role="dialog" aria-modal="true" aria-labelledby="hsup-guide-title" tabIndex={-1}>
        <button type="button" className="hsup-x" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <h2 id="hsup-guide-title">{topic.title || topic.q}</h2>
        {topic.steps ? <ol className="hsup-steps">{topic.steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className="hsup-answer">{topic.a}</p>}
        <button type="button" className="hsup-btn dark block" onClick={onClose} data-autofocus>Got it</button>
      </div>
    </div>,
    document.body,
  )
}

export function TopicsCard({ title, sub, topics, icons, onOpen }) {
  if (!topics?.length) return null
  return (
    <section className="hsup-card hsup-topics" aria-label={title}>
      <h2>{title}</h2><p className="hsup-sub">{sub}</p>
      <ul>
        {topics.map((t, i) => {
          const [Icon, tone] = icons?.[i % icons.length] || []
          return (
            <li key={t.id || t.title}>
              <button type="button" onClick={() => onOpen(t)}>
                {Icon && <span className={`hsup-tile ${tone}`} aria-hidden="true"><Icon size={18} /></span>}
                <span>{t.title}</span><ChevronRight size={17} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function TipCard({ text }) {
  if (!text) return null
  const [lead, ...rest] = text.split('. ')
  return (
    <aside className="hsup-tip" aria-label="Tip from Pao">
      <img src="/pao.png" alt="" width="52" height="56" />
      <p><b>Tip from Pao.</b> {[lead, ...rest].join('. ')}</p>
    </aside>
  )
}

export function ContactCard({ contact }) {
  if (!contact) return null
  return (
    <section className="hsup-card hsup-contact" aria-label="Contact us">
      <h2>Contact us</h2><p className="hsup-sub">Prefer to talk to a person?</p>
      <a href={`tel:${String(contact.phone).replace(/[^+\d]/g, '')}`}><span className="hsup-tile green" aria-hidden="true"><Phone size={18} /></span><span><small>Call us</small><b>{contact.phone}</b></span></a>
      <a href={`mailto:${contact.email}`}><span className="hsup-tile green" aria-hidden="true"><Mail size={18} /></span><span><small>Email us</small><b>{contact.email}</b></span></a>
    </section>
  )
}

// Frequently asked questions (patients): first one open, one open at a time, search filters questions and answers.
export function FaqCard({ faq }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(0)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return faq.map((f, i) => ({ ...f, i })).filter((f) => !needle || `${f.q} ${f.a}`.toLowerCase().includes(needle))
  }, [faq, q])
  if (!faq?.length) return null
  return (
    <section className="hsup-card hsup-faq" aria-label="Frequently asked questions">
      <div className="hsup-faq-head">
        <div><h2>Frequently asked questions</h2><p className="hsup-sub">Tap a question to see the answer</p></div>
        <label className="hsup-search small"><Search size={16} aria-hidden="true" /><span className="hsup-sr">Search questions</span><input type="search" placeholder="Search questions" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {shown.length === 0 ? <p className="hsup-empty-line">No questions match your search.</p> : (
        <ul>
          {shown.map((f) => {
            const on = open === f.i
            return (
              <li key={f.i} className={on ? 'on' : ''}>
                <h3><button type="button" aria-expanded={on} aria-controls={`faq-${f.i}`} onClick={() => setOpen(on ? -1 : f.i)}><span>{f.q}</span><ChevronDown size={18} aria-hidden="true" /></button></h3>
                {on && <div id={`faq-${f.i}`} role="region" className="hsup-faq-a"><p>{f.a}</p></div>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function Toast({ text }) {
  if (!text) return null
  return createPortal(<div className="hsup-toast" role="status" aria-live="polite">{text}</div>, document.body)
}

export function useToast() {
  const [text, setText] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  return [text, (t) => { setText(t); clearTimeout(timer.current); timer.current = setTimeout(() => setText(''), 4500) }]
}
