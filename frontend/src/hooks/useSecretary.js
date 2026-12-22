import { useEffect, useState } from 'react'
import { flowApi } from '../utils/bookingFlowApi'

// Is the signed-in therapist the secretary of a branch? Read from the server (never from a token), so a change the
// Owner makes shows up on the next refresh. -> { isSecretary, branchName, waiting, assignedAt, assignedByName, mode } | null while loading
//
// The last answer is kept in memory and in sessionStorage, so every page that mounts the sidebar starts with it already
// (no flash of "no tag" while the request is in flight); the server is still asked again and the tag updates if it changed.
const KEY = 'tp:secretary-status'
const listeners = new Set()
let cache = null
try { cache = JSON.parse(sessionStorage.getItem(KEY) || 'null') } catch { cache = null }

function publish(d) {
  cache = d
  try { sessionStorage.setItem(KEY, JSON.stringify(d)) } catch { /* private mode */ }
  listeners.forEach((fn) => fn(d))
}

let inflight = null
let lastAt = 0
function refresh(force) {
  if (inflight) return inflight
  if (!force && Date.now() - lastAt < 5000) return Promise.resolve()
  inflight = flowApi.secretaryStatus()
    .then((d) => publish(d))
    .catch(() => { if (!cache) publish({ isSecretary: false }) })
    .finally(() => { inflight = null; lastAt = Date.now() })
  return inflight
}

export default function useSecretary(role) {
  const active = role === 'Therapist'
  const [state, setState] = useState(cache)
  useEffect(() => {
    if (!active) return undefined
    const onChange = (d) => setState(d)
    listeners.add(onChange)
    if (cache) setState(cache)
    refresh(false)
    const load = () => refresh(true)
    const id = setInterval(load, 60000)
    window.addEventListener('focus', load)
    window.addEventListener('tp:booking-flow', load)
    return () => { listeners.delete(onChange); clearInterval(id); window.removeEventListener('focus', load); window.removeEventListener('tp:booking-flow', load) }
  }, [active])
  return active ? state : null
}
