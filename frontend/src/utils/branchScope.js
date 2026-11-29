// The Owner's branch switcher choice ('' = all branches), kept for this browser tab only.
const KEY = 'tp_branch_scope'

export function getBranchScope() {
  try { return sessionStorage.getItem(KEY) || '' } catch { return '' }
}
export function setBranchScope(id) {
  try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY) } catch { /* private mode: stays on all branches */ }
}
