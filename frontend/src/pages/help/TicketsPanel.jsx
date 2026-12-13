import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { getBranchScope } from '../../utils/branchScope'
import { listTickets } from './helpApi'
import { FILTERS, categoryLabel, iconFor, timeAgo } from './helpConfig'
import { StatusChip, askPao } from './HelpParts'

const PAGE = 20

// "My tickets (n)" / "+ New ticket", search, filter pills and the list, with its loading, empty, error and no-result states.
export default function TicketsPanel({ cfg, owner, onOpen, onNew, refreshKey }) {
  const [status, setStatus] = useState('')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [state, setState] = useState({ items: [], total: 0, openCount: 0, loading: true, error: false, hasMore: false, more: false })
  const alive = useRef(0)

  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t) }, [text])

  const load = useCallback(async (offset = 0) => {
    const mine = ++alive.current
    setState((s) => (offset ? { ...s, more: true } : { ...s, loading: true, error: false }))
    try {
      const branch = owner ? getBranchScope() : ''
      const d = await listTickets({ limit: PAGE, offset, ...(status ? { status } : {}), ...(q ? { q } : {}), ...(branch ? { branch } : {}) })
      if (mine !== alive.current) return
      setState((s) => ({ items: offset ? [...s.items, ...d.tickets] : d.tickets, total: d.total, openCount: d.counts?.open ?? 0, loading: false, error: false, hasMore: d.hasMore, more: false }))
    } catch {
      if (mine === alive.current) setState((s) => ({ ...s, loading: false, more: false, error: true }))
    }
  }, [status, q, owner])
  useEffect(() => { load(0) }, [load, refreshKey])

  const { items, loading, error, hasMore, more, openCount } = state
  const filtered = Boolean(status || q)
  const clear = () => { setStatus(''); setText(''); setQ('') }

  const body = () => {
    if (loading) return <ul className="hsup-list" aria-busy="true" aria-label="Loading tickets">{[0, 1, 2].map((i) => <li key={i} className="hsup-skel" aria-hidden="true"><span /><div><i /><i /></div></li>)}</ul>
    if (error) return (
      <div className="hsup-state" role="alert"><h3>We could not load your tickets</h3><p>Check your connection and try again.</p><button type="button" className="hsup-btn dark" onClick={() => load(0)}>Try again</button></div>
    )
    if (!items.length && filtered) return (
      <div className="hsup-state"><h3>No tickets match your search</h3><p>Try another word or a different filter.</p><button type="button" className="hsup-link" onClick={clear}>Clear filters</button></div>
    )
    if (!items.length) return (
      <div className="hsup-state empty">
        <img src="/pao.png" alt="" width="110" height="120" />
        <h3>No tickets yet</h3>
        <p>Ask Pao for a quick answer, or send a ticket and our team will reply.</p>
        <div className="hsup-state-btns">
          <button type="button" className="hsup-btn line" onClick={askPao}>Ask Pao first</button>
          <button type="button" className="hsup-btn dark" onClick={onNew}>Send a ticket</button>
        </div>
      </div>
    )
    return (
      <>
        <ul className="hsup-list">
          {items.map((t) => {
            const [Icon, tone] = iconFor(t)
            return (
              <li key={t.id}>
                <button type="button" className="hsup-row" onClick={() => onOpen(t.id)} aria-label={`${t.subject}, ${t.display_no}${t.unread ? ', new reply from support' : ''}`}>
                  <span className={`hsup-tile ${tone}`} aria-hidden="true"><Icon size={20} /></span>
                  <span className="hsup-row-main">
                    <span className="hsup-row-subject"><span>{t.subject}</span>{t.unread && <i className="hsup-dot" aria-hidden="true" />}</span>
                    <span className="hsup-row-meta"><span>#{t.display_no} · {categoryLabel(t)}</span>{owner && t.branch_name && <span className="hsup-m-branch"> · {t.branch_name}</span>}<span> · <span className="hsup-m-upd">Updated </span>{timeAgo(t.last_message_at || t.created_at)}</span></span>
                    {t.unread && <span className="hsup-row-new">New reply from support</span>}
                  </span>
                  <StatusChip status={t.display_status} />
                  <ChevronRight size={18} aria-hidden="true" className="hsup-chev" />
                </button>
              </li>
            )
          })}
        </ul>
        {hasMore && <button type="button" className="hsup-btn line block" onClick={() => load(items.length)} disabled={more}>{more ? 'Loading…' : 'Load more'}</button>}
      </>
    )
  }

  return (
    <section className="hsup-card hsup-tickets" aria-label="My tickets">
      <div className="hsup-bar">
        <div className="hsup-tabs" role="tablist" aria-label="Support">
          <button type="button" role="tab" aria-selected="true" className="on">My tickets{openCount > 0 && <span className="hsup-count">{openCount}</span>}</button>
          <button type="button" role="tab" aria-selected="false" onClick={onNew}><Plus size={15} aria-hidden="true" /> New ticket</button>
        </div>
        <label className="hsup-search"><Search size={17} aria-hidden="true" /><span className="hsup-sr">Search tickets</span><input type="search" placeholder="Search tickets" value={text} onChange={(e) => setText(e.target.value)} /></label>
      </div>
      <div className="hsup-pills" role="group" aria-label="Filter tickets">
        {FILTERS.map(([k, label]) => <button key={label} type="button" aria-pressed={status === k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{label}</button>)}
      </div>
      {body()}
    </section>
  )
}
