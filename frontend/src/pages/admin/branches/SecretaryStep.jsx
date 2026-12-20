import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { authFetch } from '../../../utils/session'
import { initials } from './branchConstants'

// Disabled rows say why (mockup 525). Only 'available' and 'current' can be picked.
const TAG = { manager: 'Manager', other_branch: 'Other branch', secretary_elsewhere: 'Secretary elsewhere' }
const MODES = [
  ['secretary_only', 'Secretary only', 'Only the secretary sees the Review button. The Owner can still view payments.', true],
  ['secretary_and_owner', 'Secretary and Owner', 'Either can confirm a payment. The first one to act wins.', false],
]

// Step 3 of Edit branch: who checks that parents paid the right amount (GCash, Maya, GoTyme) for this branch.
// value: { employeeId: string | '', mode: 'secretary_only' | 'secretary_and_owner' }. Saved by the modal through PUT /api/branches/:id/secretary.
export default function SecretaryStep({ branch, value, onChange }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [picking, setPicking] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef(null)

  useEffect(() => {
    let live = true
    authFetch(`/api/branches/${branch.id}/secretary`).then((d) => { if (live) setList(d.candidates) }).catch((e) => { if (live) { setList([]); setError(e.message) } })
    return () => { live = false }
  }, [branch.id])

  useEffect(() => {
    if (!picking) return undefined
    const away = (e) => { if (!box.current?.contains(e.target)) setPicking(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [picking])

  const chosen = list?.find((c) => c.id === value.employeeId) || null
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (list || []).filter((c) => !needle || `${c.name} ${c.role} ${c.specialty}`.toLowerCase().includes(needle))
  }, [list, q])
  const set = (patch) => onChange({ ...value, ...patch })
  const staffRows = shown.filter((c) => c.state === 'available' || c.state === 'current')
  const otherRows = shown.filter((c) => !(c.state === 'available' || c.state === 'current'))
  const row = (c) => {
    const off = !(c.state === 'available' || c.state === 'current')
    return (
      <li key={c.id} role="option" aria-selected={c.id === value.employeeId} aria-disabled={off}>
        <button type="button" disabled={off} className={off ? 'off' : ''} onClick={() => { set({ employeeId: c.id }); setPicking(false); setQ('') }}>
          <span className="br-avatar">{initials(c.name)}</span>
          <span className="brm-who"><strong>{c.name}</strong><small>{c.role === 'Branch manager' ? 'Branch manager' : `${c.role}${c.specialty && c.specialty !== c.role ? ` · ${c.specialty}` : ''}`}{c.state === 'other_branch' && c.branchName ? ` · ${c.branchName}` : ''}</small></span>
          {off ? <em className="br-pill gray">{TAG[c.state]}</em> : c.id === value.employeeId ? <Check size={16} aria-label="Selected" /> : null}
        </button>
      </li>
    )
  }

  return (
    <>
      <p className="br-eyebrow">Branch secretary</p>
      {chosen && !picking ? (
        <div className="brs-card">
          <span className="br-avatar big">{initials(chosen.name)}</span>
          <div className="brs-who">
            <strong>{chosen.name} <em className="br-pill gray">{chosen.role}</em></strong>
            <small>{[chosen.specialty, chosen.branchName, 'Active'].filter(Boolean).join(' · ')}</small>
          </div>
          <button type="button" className="br-link" onClick={() => setPicking(true)}>Change</button>
          <button type="button" className="br-link danger" onClick={() => set({ employeeId: '' })}>Remove</button>
        </div>
      ) : (
        <div className="br-field" ref={box}>
          <div className="br-input brs-search">
            <Search size={16} aria-hidden="true" />
            <input autoFocus={picking} value={q} onFocus={() => setPicking(true)} onChange={(e) => { setQ(e.target.value); setPicking(true) }} placeholder={`Search staff in ${branch.name}...`} aria-label="Search staff" />
            {picking && value.employeeId && <button type="button" className="br-link" onClick={() => setPicking(false)} aria-label="Keep the current secretary"><X size={15} /></button>}
          </div>
          {picking && (
            <div className="brm-drop" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setPicking(false) } }}>
              <ul role="listbox" aria-label="Staff">
                {staffRows.map(row)}
                {otherRows.length > 0 && <li className="brs-sep" aria-hidden="true" />}
                {otherRows.map(row)}
                {list && !shown.length && <li className="brm-none">No staff found.</li>}
                {list === null && <li className="brm-none">Loading staff…</li>}
              </ul>
            </div>
          )}
          {!picking && !chosen && <p className="br-hint">No secretary yet. Until you choose one, the Owner checks payments.</p>}
        </div>
      )}

      <p className="br-eyebrow" style={{ marginTop: 16 }}>Who can verify payments</p>
      <div className="brs-modes" role="radiogroup" aria-label="Who can verify payments">
        {MODES.map(([id, label, text, rec]) => (
          <button key={id} type="button" role="radio" aria-checked={value.mode === id} className={value.mode === id ? 'on' : ''} onClick={() => set({ mode: id })}>
            <span className="brs-radio" aria-hidden="true" />
            <span><strong>{label}{rec && <em className="br-pill green">Recommended</em>}</strong><small>{text}</small></span>
          </button>
        ))}
      </div>

      <ul className="brs-info">
        <li className="ok"><Check size={14} aria-hidden="true" /> Can confirm or reject GCash, Maya and GoTyme payments for this branch only.</li>
        <li className="ok"><Check size={14} aria-hidden="true" /> Gets a Secretary tag, visible to the {branch.name} team.</li>
        <li className="no"><X size={14} aria-hidden="true" /> Cannot change prices, refund payments or see other branches.</li>
      </ul>
      <p className="br-hint">One secretary per branch. Only staff of this branch can be picked.</p>
      {error && <p className="br-error" role="alert">{error}</p>}
    </>
  )
}
