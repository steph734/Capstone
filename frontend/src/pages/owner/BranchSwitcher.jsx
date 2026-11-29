import { useEffect, useState } from 'react'
import { getBranchScope, setBranchScope } from '../../utils/branchScope'

// The Owner picks All branches or one. The choice is sent with every request (see installAuthFetch) and the page reloads
// so all figures follow it. The server decides what each role may see; a Manager never gets this control.
export default function BranchSwitcher() {
  const [branches, setBranches] = useState([])
  const value = getBranchScope()
  useEffect(() => {
    fetch('/api/branches').then((r) => r.json()).then((d) => setBranches(d.branches || [])).catch(() => {})
  }, [])
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: '#2c4a3e' }}>
      Branch
      <select
        value={value}
        onChange={(e) => { setBranchScope(e.target.value); window.location.reload() }}
        style={{ minHeight: 40, padding: '0 10px', borderRadius: 12, border: '1px solid #dbe7e2', background: '#fff', color: '#1d3a30', font: 'inherit', maxWidth: 220 }}
      >
        <option value="">All branches</option>
        {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
        {value && branches.length > 0 && !branches.some((b) => b.id === value) && <option value={value}>Selected branch</option>}
      </select>
    </label>
  )
}
