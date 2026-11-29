import { useEffect, useRef, useState } from 'react'
import { Building2, Check, ChevronDown, Lock } from 'lucide-react'
import { authFetch } from '../../utils/session'
import { getBranchScope, setBranchScope } from '../../utils/branchScope'
import './BranchSwitcher.css'

// Owner: "All branches" or one branch. The choice is kept in the address (?branch=) and for this tab, and the page
// reloads so every number follows it. Manager: a locked chip naming their own branch (the server enforces it).
export default function BranchSwitcher({ locked = false }) {
  const [branches, setBranches] = useState([])
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const value = locked ? '' : getBranchScope()

  useEffect(() => {
    authFetch('/api/owner/dashboard', { query: { view: 'branches' } }).then((d) => setBranches(d.branches || [])).catch(() => {})
  }, [])
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus() } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  if (locked) {
    return (
      <div className="bsw-chip locked">
        <Building2 size={18} aria-hidden="true" />
        <span><small>Your branch</small><strong>{branches[0]?.name || '…'}</strong></span>
        <Lock size={14} aria-label="Locked to your branch" />
      </div>
    )
  }
  const pick = (id) => {
    setBranchScope(id)
    const url = new URL(window.location.href)
    url.searchParams.set('branch', id || 'all')
    window.location.assign(url.pathname + url.search)
  }
  const current = branches.find((b) => b.id === value)
  const item = (id, name, subtitle, warn) => (
    <li key={id || 'all'}>
      <button type="button" aria-current={value === id} onClick={() => pick(id)}>
        <span className="bsw-ico"><Building2 size={17} aria-hidden="true" /></span>
        <span className="bsw-text"><strong>{name}</strong><small>{subtitle}</small></span>
        {warn && <em>Needs a manager</em>}
        {value === id && <Check size={17} aria-label="Selected" />}
      </button>
    </li>
  )
  return (
    <div className="bsw" ref={box}>
      <button type="button" className="bsw-chip" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Building2 size={18} aria-hidden="true" />
        <span><small>Branch</small><strong>{value ? current?.name || 'Selected branch' : 'All branches'}</strong></span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="bsw-menu">
          <p>View dashboard for</p>
          <ul>
            {item('', 'All branches', `${branches.length} ${branches.length === 1 ? 'branch' : 'branches'}`)}
            {branches.map((b) => item(b.id, b.name, b.subtitle, b.needsManager))}
          </ul>
        </div>
      )}
    </div>
  )
}
