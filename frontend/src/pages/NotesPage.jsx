import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Eye, Lock, MessageSquare, Search, Sun, ChartColumn, NotebookText } from 'lucide-react'
import PatientSidebar from '../components/PatientSidebar'
import './PageWithSidebar.css'
import { authFetch, unescapeHtml } from '../utils/session'
import './SharedNotes.css'

// Patient / guardian "Notes": ONLY notes the therapist shared, and only the sections they ticked (the server removes the
// rest before the response is sent, so there is nothing to hide here). Read only, in the same notebook look the therapist uses.
const SECTIONS = [
  { key: 'subjective', label: 'Subjective', Icon: MessageSquare, cls: 'pn-s' },
  { key: 'objective', label: 'Objective', Icon: Eye, cls: 'pn-o' },
  { key: 'assessment', label: 'Assessment', Icon: ChartColumn, cls: 'pn-a' },
  { key: 'plan', label: 'Plan', Icon: Sun, cls: 'pn-p' },
]
const day = (iso, opts) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-US', opts) }
const longDay = (iso) => day(iso, { month: 'long', day: 'numeric', year: 'numeric' })
const shortDay = (iso) => day(iso, { month: 'short', day: 'numeric', year: 'numeric' })
const stamp = (ts) => (ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/, (\d{1,2}:\d{2})/, ' at $1') : '')
const text = (v) => unescapeHtml(v || '')
const useNarrow = () => {
  const get = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  const [n, setN] = useState(get)
  useEffect(() => { const mq = window.matchMedia('(max-width: 767px)'); const on = () => setN(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on) }, [])
  return n
}

function SignatureBlock({ sig, label = 'Therapist signature', who }) {
  if (!sig) return null
  const name = who || sig.signedBy
  return (
    <div className="pn-sig">
      <p className="pn-sig-label">{label}</p>
      <div className="pn-sig-row">
        <div className="pn-sig-img">{sig.image ? <img src={sig.image} alt={`Signature of ${name || 'the therapist'}`} /> : <span className="pn-sig-none" />}</div>
        <div className="pn-sig-text">
          <b>{name ? `${name}, Therapist` : 'Therapist'}</b>
          {sig.signedAt && <span>Signed {stamp(sig.signedAt)}</span>}
          <span className="pn-locked"><Lock size={12} aria-hidden="true" />Signed and locked</span>
        </div>
      </div>
    </div>
  )
}

function Notebook({ note, detail, sharedOn, narrow }) {
  return (
    <div className="pn-notebook">
      {!narrow && <div className="pn-spiral" aria-hidden="true">{Array.from({ length: 6 }).map((_, i) => <i key={i} className="pn-ring" />)}</div>}
      <div className="pn-paper">
        <div className="pn-title-row">
          <h2 className="pn-title">Session Note</h2>
          <span className="pn-chip"><Lock size={12} aria-hidden="true" />Shared with you</span>
        </div>
        <dl className="pn-fields">
          <div><dt>Date:</dt><dd>{longDay(note.date)}</dd></div>
          <div><dt>Patient:</dt><dd>{text(note.patientName)}</dd></div>
          <div><dt>From:</dt><dd>{text(note.therapistName)}, Therapist</dd></div>
        </dl>
        <hr className="pn-rule" />
        {note.summary && <div className="pn-summary"><b>Summary from your therapist</b><p>{text(note.summary)}</p></div>}
        {SECTIONS.filter((s) => detail?.sections && s.key in detail.sections).map(({ key, label, Icon, cls }) => (
          <section key={key} className="pn-section">
            <h3 className={`pn-pill ${cls}`}><Icon size={14} aria-hidden="true" />{label}</h3>
            <div className="pn-body">{text(detail.sections[key]) || '—'}</div>
          </section>
        ))}
        {detail === undefined && <p className="pn-loading">Opening the note…</p>}
        {(detail?.addenda || []).map((a) => (
          <section key={a.id} className="pn-section pn-addendum">
            <h3 className="pn-pill pn-ad">Addendum</h3>
            <div className="pn-body">{text(a.text)}</div>
            <SignatureBlock sig={{ image: a.signatureImage, signedAt: a.signedAt, signedBy: a.signedBy }} label="Addendum signature" />
          </section>
        ))}
        {detail && <SignatureBlock sig={detail.signature} />}
        <p className="pn-foot"><Lock size={13} aria-hidden="true" />Read only. Shared by your therapist on {shortDay(sharedOn)}.</p>
      </div>
    </div>
  )
}

export default function NotesPage({ user, onLogout, betaTier }) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [notes, setNotes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [params, setParams] = useSearchParams()
  const [detail, setDetail] = useState({}) // note id -> full shared note (or null when it could not be opened)
  const [reading, setReading] = useState(false) // phone: the full-screen reader is open
  const [linkMsg, setLinkMsg] = useState('')
  const narrow = useNarrow()
  const urlNote = params.get('note')
  const [selectedId, setSelectedId] = useState(urlNote)

  const load = () => {
    setLoading(true); setError('')
    return authFetch('/api/notes/patient-list')
      .then((d) => setNotes(d.notes || []))
      .catch((err) => setError(err.code === 'NO_SESSION' ? 'Please sign in again to read your notes.' : (err.message || 'Could not load your notes.')))
      .finally(() => setLoading(false))
  }
  useEffect(() => { if (user?.email) load(); else setLoading(false) }, [user?.email]) // eslint-disable-line react-hooks/exhaustive-deps

  // The email button: ?note=<id>&t=<token>. The token is checked once by the server; an expired one falls back to the list.
  useEffect(() => {
    const t = params.get('t')
    if (!urlNote) return
    setSelectedId(urlNote); if (narrow) setReading(true)
    if (t) {
      authFetch(`/api/notes/${urlNote}`, { query: { t } }).then((d) => setDetail((m) => ({ ...m, [urlNote]: d.note }))).catch((err) => setLinkMsg(err.code === 'LINK_EXPIRED' ? 'That email link has expired. Pick the note from the list.' : 'That note is not available.'))
      const next = new URLSearchParams(params); next.delete('t'); setParams(next, { replace: true }) // never leave the token in the address bar
    }
  }, [urlNote]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return notes.filter((n) => !q || longDay(n.date).toLowerCase().includes(q) || text(n.sharedSummary).toLowerCase().includes(q) || text(n.therapistName).toLowerCase().includes(q))
  }, [notes, search])
  const selected = notes.find((n) => n.id === selectedId) || (!narrow ? list[0] : null) || null

  // Fetch the one note being read: this is where the signature and any shared addenda come from.
  useEffect(() => {
    if (!selected || detail[selected.id] !== undefined) return
    authFetch(`/api/notes/${selected.id}`).then((d) => setDetail((m) => ({ ...m, [selected.id]: d.note }))).catch(() => setDetail((m) => ({ ...m, [selected.id]: null })))
  }, [selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (n) => { setSelectedId(n.id); setLinkMsg(''); if (narrow) setReading(true) }
  const sections = (n) => SECTIONS.filter((s) => s.key in (n.sections || {}))
  const reader = selected && (
    <div className={`pn-reader${narrow ? ' full' : ''}`}>
      {narrow && <div className="pn-reader-bar"><button type="button" className="pn-back" onClick={() => setReading(false)}><ArrowLeft size={18} aria-hidden="true" />Notes</button></div>}
      {linkMsg && <p className="pn-banner" role="status">{linkMsg}</p>}
      {detail[selected.id] === null ? <p className="pn-banner" role="alert">This note could not be opened. It may no longer be shared.</p>
        : <Notebook note={selected} detail={detail[selected.id]} sharedOn={selected.sharedAt || selected.date} narrow={narrow} />}
    </div>
  )

  return (
    <div className="page-with-sidebar">
      <PatientSidebar user={user} onLogout={onLogout} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} betaTier={betaTier} profilePath="/patient/profile" />
      <main className="page-content pn-page">
        <button className="mobile-menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        {narrow && reading && selected ? reader : (
          <>
            <header className="pn-head"><h1>Notes</h1><p>Notes your therapist chose to share with you</p></header>
            {loading ? <p className="pn-loading">Loading your notes…</p> : error ? <p className="pn-banner" role="alert">{error} <button type="button" className="pn-link" onClick={load}>Try again</button></p> : notes.length === 0 ? (
              <div className="pn-empty">
                <span className="pn-empty-icon" aria-hidden="true"><NotebookText size={30} /></span>
                <h2>No shared notes yet</h2>
                <p>Your therapist writes notes after each session. They show up here only when your therapist shares them with you, and you will get an email when that happens.</p>
              </div>
            ) : (
              <div className="pn-split">
                <aside className="pn-list" aria-label="Shared notes">
                  <div className="pn-list-head"><h2>Notes</h2></div>
                  <label className="pn-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search notes</span><input type="search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
                  {list.length === 0 ? <p className="pn-none">No notes match your search.</p> : list.map((n) => (
                    <article key={n.id} className={`pn-card${selected?.id === n.id && !narrow ? ' on' : ''}`}>
                      <button type="button" className="pn-card-main" onClick={() => open(n)} aria-current={selected?.id === n.id ? 'true' : undefined}>
                        <span className="pn-card-top"><b>{shortDay(n.date)}</b><span className="pn-chip small">Shared</span></span>
                        <span className="pn-from">From {text(n.therapistName)}, Therapist</span>
                        <span className="pn-chips">{sections(n).map((s) => <span key={s.key} className="pn-sec-chip">{s.label}</span>)}</span>
                        {n.sharedSummary && <span className="pn-card-summary">{text(n.sharedSummary)}</span>}
                      </button>
                      {narrow && <button type="button" className="pn-read" onClick={() => open(n)}>Read note</button>}
                    </article>
                  ))}
                  <p className="pn-count">{notes.length} shared note{notes.length === 1 ? '' : 's'}</p>
                </aside>
                {!narrow && reader}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
