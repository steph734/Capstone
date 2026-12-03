// Super Admin "Open modules": while a view-as / module / sandbox session is open, the browser holds the SCOPED token
// (sessionToken) and remembers the Super Admin's own token and user here, in sessionStorage (this tab only, gone when
// the tab closes). Exit view puts them back. Nothing here is ever a password.
import { authFetch, getSessionToken, setSessionToken } from '../utils/session'

const KEY = 'tp:sa-return'

export function saveReturn(token, user) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ token, user })) } catch { /* storage unavailable: Exit view signs out instead */ }
}
export function getReturn() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null') } catch { return null }
}
export function clearReturn() {
  try { sessionStorage.removeItem(KEY) } catch { /* ignore */ }
}

export const homeFor = (role) => (role === 'Owner' || role === 'Manager' ? '/owner/dashboard' : role === 'Therapist' ? '/therapist/dashboard' : '/dashboard')

// Starts a view from the Open modules page. `call` resolves to { token, user } from /api/super-admin/*.
export async function enterView(call, superAdmin) {
  const out = await call()
  if (!getReturn()) saveReturn(getSessionToken(), superAdmin)
  setSessionToken(out.token)
  return out.user
}

// Ends the view on the server (best effort) and gives back the Super Admin's own user (or null if it is gone).
export async function exitView() {
  try { await authFetch('/api/super-admin/view-as/exit', { method: 'POST', body: {} }) } catch { /* already ended or expired */ }
  const back = getReturn()
  clearReturn()
  setSessionToken(back?.token || '')
  return back?.user || null
}
