// The Owner's branch switcher choice ('' = all branches), kept for this browser tab only.
const KEY = 'tp_branch_scope'

export function getBranchScope() {
  // ?branch=<id|all> in the address wins (a shared link or a reload keeps the choice).
  try {
    const asked = new URLSearchParams(window.location.search).get('branch')
    if (asked === 'all') setBranchScope('')
    else if (/^[a-f0-9]{24}$/i.test(asked || '')) setBranchScope(asked)
  } catch { /* no address available */ }
  try { return sessionStorage.getItem(KEY) || '' } catch { return '' }
}
export function setBranchScope(id) {
  try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY) } catch { /* private mode: stays on all branches */ }
}
