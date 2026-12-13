import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, FileText, Image as ImageIcon, Paperclip, RotateCcw, Send, X } from 'lucide-react'
import { announceChange, attachmentUrl, fileProblem, getTicket, replyTicket, setTicketStatus, sizeText, MAX_FILES } from './helpApi'
import { categoryLabel, fullStamp, stamp } from './helpConfig'
import { StatusChip } from './HelpParts'
import { URGENCY_OPTIONS } from './helpConfig'

const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

// Ticket text is shown as plain text (React escapes it): no HTML ever runs.
function Bubble({ m, name, onOpenFile }) {
  const mine = m.from === 'me'
  return (
    <div className={`hs-msg ${mine ? 'me' : 'them'}`}>
      <span className="hs-avatar" aria-hidden="true">{mine ? initials(name) : <img src="/pao.png" alt="" />}</span>
      <div className="hs-msg-main">
        <p className="hs-msg-who"><b>{mine ? 'You' : 'TherapyPro Support'}</b>{m.is_new && <em className="hs-newtag">New</em>}<span>{stamp(m.created_at)}</span></p>
        <div className={`hs-bubble${m.is_new ? ' new' : ''}`}>
          <p>{m.body}</p>
          {m.attachments.length > 0 && (
            <div className="hs-attach">
              {m.attachments.map((a) => (
                <button key={a.index} type="button" onClick={() => onOpenFile(m, a)}>
                  {a.file_type === 'application/pdf' ? <FileText size={15} aria-hidden="true" /> : <ImageIcon size={15} aria-hidden="true" />}<span>{a.file_name}</span>{a.size ? <small>{sizeText(a.size)}</small> : null}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function TicketSide({ ticket, role, replyHours }) {
  const rows = [
    ['Status', <StatusChip key="s" status={ticket.display_status} />],
    ['Category', categoryLabel(ticket)],
    ...(ticket.urgency ? [['Priority', URGENCY_OPTIONS.find((u) => u.id === ticket.urgency)?.title || '—']] : []),
    ...(role !== 'Patient' && ticket.branch_name ? [['Branch', ticket.branch_name]] : []),
    ...(role !== 'Patient' && ticket.patient_name ? [['Patient', ticket.patient_name]] : []),
    ...(role === 'Patient' && ticket.appointment_label ? [['Appointment', ticket.appointment_label.split(' · ')[0]]] : []),
    ['Created', fullStamp(ticket.created_at)],
    ['Last update', stamp(ticket.last_message_at || ticket.created_at)],
    ['Handled by', 'Support team'],
  ]
  return (
    <>
      <section className="hs-card hs-details" aria-label="Ticket details">
        <h2>Ticket details</h2>
        <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>
      <p className="hs-fixed">Fixed? Mark it as resolved. If the problem comes back, you can reopen this ticket within 7 days.</p>
    </>
  )
}

export default function TicketDetail({ id, role, onBack, onLoaded, showToast }) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  const [text, setText] = useState('')
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const sending = useRef(false)
  const input = useRef(null)
  const end = useRef(null)

  const load = useCallback(() => getTicket(id).then((d) => { setData(d); setFailed(false); onLoaded?.(d.ticket); announceChange() }).catch(() => setFailed(true)), [id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load() }, [load])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [data?.messages.length])

  const openFile = async (m, a) => {
    try { const { url } = await attachmentUrl(m.id, a.index); window.open(url, '_blank', 'noopener') } catch { setError('We could not open that file. Please try again.') }
  }
  const pick = (list) => {
    setError('')
    const next = [...files]
    for (const f of Array.from(list || [])) { const p = fileProblem(f, next); if (p) { setError(p); break } next.push(f) }
    setFiles(next); if (input.current) input.current.value = ''
  }
  const send = async () => {
    if (sending.current || (!text.trim() && !files.length)) return
    sending.current = true; setBusy('send'); setError('')
    try { await replyTicket(id, text.trim(), files); setText(''); setFiles([]); await load() } catch (e) { setError(e.status && e.status < 500 ? e.message : 'We could not send your reply. Please try again.') } finally { sending.current = false; setBusy('') }
  }
  const change = async (action) => {
    setBusy(action); setError('')
    try { await setTicketStatus(id, action); showToast(action === 'resolve' ? 'Ticket marked as resolved.' : 'Ticket reopened.'); await load() } catch (e) { setError(e.status && e.status < 500 ? e.message : 'We could not update the ticket. Please try again.') } finally { setBusy('') }
  }

  if (failed) return (
    <section className="hs-card hs-thread"><button type="button" className="hs-back" onClick={onBack}><ChevronLeft size={16} aria-hidden="true" /> My tickets</button>
      <div className="hs-state" role="alert"><h3>We could not open this ticket</h3><p>It may not exist, or the connection dropped.</p><button type="button" className="hs-btn dark" onClick={load}>Try again</button></div></section>
  )
  if (!data) return <section className="hs-card hs-thread" aria-busy="true"><div className="hs-skel-thread" aria-label="Loading ticket"><i /><i /><i /></div></section>

  const { ticket, messages } = data
  const resolved = ticket.display_status === 'resolved'
  const closed = ticket.status === 'closed'
  return (
    <section className="hs-card hs-thread" aria-label="Support ticket">
      <div className="hs-thread-head">
        <div><p className="hs-no">#{ticket.display_no}</p><h2>{ticket.subject}</h2></div>
        <StatusChip status={ticket.display_status} />
      </div>
      <div className="hs-msgs" aria-live="polite">
        {messages.map((m) => <Bubble key={m.id} m={m} name={role} onOpenFile={openFile} />)}
        <div ref={end} />
      </div>

      {resolved ? (
        <div className="hs-reply resolved">
          <p>{closed ? 'This ticket is closed. Please send a new ticket if you still need help.' : ticket.can_reopen ? 'This ticket is resolved. If the problem came back, you can reopen it.' : 'This ticket was resolved more than 7 days ago. Please send a new ticket.'}</p>
          {ticket.can_reopen && <button type="button" className="hs-btn line" onClick={() => change('reopen')} disabled={Boolean(busy)}><RotateCcw size={16} aria-hidden="true" /> {busy === 'reopen' ? 'Reopening…' : 'Reopen ticket'}</button>}
        </div>
      ) : (
        <div className="hs-reply">
          <textarea aria-label="Reply" rows={3} maxLength={1000} placeholder="Write a reply" value={text} onChange={(e) => setText(e.target.value)} />
          {files.length > 0 && <ul className="hs-files">{files.map((f, i) => <li key={`${f.name}-${i}`}><FileText size={16} aria-hidden="true" /><span>{f.name}</span><small>{sizeText(f.size)}</small><button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><X size={15} aria-hidden="true" /></button></li>)}</ul>}
          {error && <p className="hs-error" role="alert">{error}</p>}
          <div className="hs-reply-bar">
            <button type="button" className="hs-btn line" onClick={() => input.current?.click()} disabled={files.length >= MAX_FILES} aria-label="Attach a file"><Paperclip size={16} aria-hidden="true" /> <span className="hs-attach-label">Attach</span></button>
            <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf" onChange={(e) => pick(e.target.files)} aria-label="Attach a file" />
            <span className="hs-spacer" />
            <button type="button" className="hs-btn mint" onClick={() => change('resolve')} disabled={Boolean(busy)}><Check size={16} aria-hidden="true" /> Mark as resolved</button>
            <button type="button" className="hs-btn dark" onClick={send} disabled={Boolean(busy) || (!text.trim() && !files.length)} aria-busy={busy === 'send'}>{busy === 'send' ? <span className="hs-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />} Send reply</button>
          </div>
        </div>
      )}
      {resolved && error && <p className="hs-error" role="alert">{error}</p>}
    </section>
  )
}
