import { useEffect, useRef, useState } from 'react'
import { Building2, CalendarDays, ChevronDown, FileText, Info, Send, Upload, UserRound, Users, X } from 'lucide-react'
import { ticketContext } from '../../components/PaoBot/api'
import { getBranchScope } from '../../utils/branchScope'
import { createTicket, fileProblem, sizeText, MAX_FILES } from './helpApi'
import { URGENCY_OPTIONS } from './helpConfig'

const SUBJECT_MAX = 120
const MESSAGE_MAX = 1000

function SelectField({ id, label, optional, icon: Icon, value, onChange, children, disabled }) {
  return (
    <div className="hs-field">
      <div className="hs-field-head"><label htmlFor={id}>{label}</label>{optional && <span>optional</span>}</div>
      <div className="hs-select">
        <Icon size={18} aria-hidden="true" />
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>{children}</select>
        <ChevronDown size={17} aria-hidden="true" className="hs-select-chev" />
      </div>
    </div>
  )
}

// "Tell us what is wrong": the role's categories and fields (see helpConfig.js), up to 3 files, one send even on a double click.
export default function NewTicket({ role, cfg, options, replyHours, initial = {}, onSubject, onCancel, onSent }) {
  const [topic, setTopic] = useState('')
  const [subject, setSubject] = useState((initial.subject || '').slice(0, SUBJECT_MAX))
  const [message, setMessage] = useState((initial.message || '').slice(0, MESSAGE_MAX))
  const [urgency, setUrgency] = useState('can_wait')
  const [branchId, setBranchId] = useState(() => { const s = getBranchScope(); return options?.branches?.some((b) => b.id === s) ? s : '' })
  const [patientId, setPatientId] = useState('')
  const [appointmentId, setAppointmentId] = useState('')
  const [files, setFiles] = useState([])
  const [fileError, setFileError] = useState('')
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState({})
  const sending = useRef(false)
  const input = useRef(null)
  const ready = Boolean(topic && subject.trim() && message.trim())

  useEffect(() => { onSubject?.(subject) }, [subject]) // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = (list) => {
    setFileError('')
    const next = [...files]
    for (const f of Array.from(list || [])) {
      const problem = fileProblem(f, next)
      if (problem) { setFileError(problem); break }
      next.push(f)
    }
    setFiles(next)
    if (input.current) input.current.value = ''
  }

  const submit = async (e) => {
    e.preventDefault()
    if (sending.current || !ready) return
    sending.current = true // a second click while this one is on its way does nothing
    setBusy(true); setError(''); setFields({})
    try {
      const out = await createTicket({
        topic, subject: subject.trim(), message: message.trim(), source: 'help_page', context: ticketContext(),
        ...(cfg.urgency ? { urgency } : {}),
        ...(branchId ? { branchId } : {}), ...(patientId ? { patientId } : {}), ...(appointmentId ? { appointmentId } : {}),
      }, files)
      onSent(out)
    } catch (err) {
      setFields(err.fields || {})
      setError(err.status === 429 ? err.message : err.status && err.status < 500 ? err.message : 'We could not send your ticket. Please try again.')
      setBusy(false); sending.current = false
    }
  }

  return (
    <section className="hs-card hs-new" aria-label="New ticket">
      <div className="hs-tabs" role="tablist" aria-label="Support">
        <button type="button" role="tab" aria-selected="false" onClick={onCancel}>My tickets</button>
        <button type="button" role="tab" aria-selected="true" className="on">+ New ticket</button>
      </div>
      <h2 className="hs-form-title">Tell us what is wrong</h2>
      <p className="hs-sub">We usually reply within {replyHours} {replyHours === 1 ? 'hour' : 'hours'}.</p>

      <form onSubmit={submit} noValidate>
        <p className="hs-label" id="hs-about">What is it about?</p>
        <div className="hs-chips" role="radiogroup" aria-labelledby="hs-about" aria-required="true">
          {cfg.categories.map((c) => <button key={c.id} type="button" role="radio" aria-checked={topic === c.id} className={topic === c.id ? 'on' : ''} onClick={() => setTopic(c.id)}>{c.label}</button>)}
        </div>
        {fields.category && <p className="hs-error" role="alert">{fields.category}</p>}

        {cfg.fields.length > 0 && (
          <div className="hs-two">
            {cfg.fields.includes('branch') && (role === 'Owner'
              ? (
                <SelectField id="hs-branch" label="Branch" icon={Building2} value={branchId} onChange={setBranchId}>
                  <option value="">All branches</option>
                  {(options?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </SelectField>
              ) : (
                <div className="hs-field">
                  <div className="hs-field-head"><label htmlFor="hs-branch-ro">Branch</label></div>
                  <div className="hs-select ro"><Building2 size={18} aria-hidden="true" /><input id="hs-branch-ro" readOnly value={options?.branch?.name || 'Your branch'} /></div>
                </div>
              ))}
            {cfg.fields.includes('patient') && (
              <SelectField id="hs-patient" label="Patient" optional icon={Users} value={patientId} onChange={setPatientId}>
                <option value="">No patient</option>
                {(options?.patients || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </SelectField>
            )}
            {cfg.fields.includes('appointment') && (
              <div className="hs-full">
                <SelectField id="hs-appt" label="Related appointment" optional icon={CalendarDays} value={appointmentId} onChange={setAppointmentId}>
                  <option value="">No appointment</option>
                  {(options?.appointments || []).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </SelectField>
              </div>
            )}
          </div>
        )}

        <div className="hs-field">
          <label htmlFor="hs-subject" className="hs-label">Subject</label>
          <input id="hs-subject" className={`hs-input${fields.subject ? ' bad' : ''}`} value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} aria-invalid={Boolean(fields.subject)} />
          {fields.subject && <p className="hs-error" role="alert">{fields.subject}</p>}
        </div>

        {cfg.urgency && (
          <>
            <p className="hs-label" id="hs-urgent">How urgent is it?</p>
            <div className="hs-urgency" role="radiogroup" aria-labelledby="hs-urgent">
              {URGENCY_OPTIONS.map((u) => (
                <button key={u.id} type="button" role="radio" aria-checked={urgency === u.id} className={urgency === u.id ? 'on' : ''} onClick={() => setUrgency(u.id)}>
                  <i aria-hidden="true" /><span><b>{u.title}</b><small>{u.sub}</small></span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="hs-field">
          <div className="hs-field-head"><label htmlFor="hs-message" className="hs-label">What happened?</label><span className="hs-counter" aria-live="polite">{message.length} / {MESSAGE_MAX}</span></div>
          <textarea id="hs-message" className={`hs-input area${fields.message ? ' bad' : ''}`} rows={5} maxLength={MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} aria-invalid={Boolean(fields.message)} />
          {fields.message && <p className="hs-error" role="alert">{fields.message}</p>}
        </div>

        <p className="hs-label">Screenshot <span className="hs-opt">(optional)</span></p>
        <div
          className={`hs-drop${drag ? ' drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}
        >
          <button type="button" onClick={() => input.current?.click()} disabled={files.length >= MAX_FILES}><Upload size={18} aria-hidden="true" /> Add a file</button>
          <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf" onChange={(e) => addFiles(e.target.files)} aria-label="Add a file" />
        </div>
        {files.length > 0 && (
          <ul className="hs-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}><FileText size={16} aria-hidden="true" /><span>{f.name}</span><small>{sizeText(f.size)}</small>
                <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><X size={15} aria-hidden="true" /></button></li>
            ))}
          </ul>
        )}
        {fileError && <p className="hs-error" role="alert">{fileError}</p>}
        <p className="hs-hint">PNG, JPG, WebP or PDF. Up to {MAX_FILES} files, 5 MB each.</p>

        <p className="hs-infoline"><Info size={17} aria-hidden="true" />{cfg.info}</p>
        {error && <p className="hs-error big" role="alert">{error}</p>}
        <div className="hs-actions">
          <button type="button" className="hs-btn line" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className="hs-btn dark grow" disabled={!ready || busy} aria-busy={busy}>
            {busy ? <><span className="hs-spin" aria-hidden="true" /> Sending…</> : <><Send size={17} aria-hidden="true" /> Send ticket</>}
          </button>
        </div>
      </form>
    </section>
  )
}
