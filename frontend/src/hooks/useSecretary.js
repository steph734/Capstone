import { useEffect, useState } from 'react'
import { flowApi } from '../utils/bookingFlowApi'

// Is the signed-in therapist the secretary of a branch? Read from the server every time (never from a token), so a change the
// Owner makes shows up on the next refresh. -> { isSecretary, branchName, waiting, assignedAt, assignedByName, mode } | null while loading
export default function useSecretary(role) {
  const [state, setState] = useState(null)
  const active = role === 'Therapist'
  useEffect(() => {
    if (!active) return undefined
    let live = true
    const load = () => flowApi.secretaryStatus().then((d) => { if (live) setState(d) }).catch(() => { if (live) setState({ isSecretary: false }) })
    load()
    const id = setInterval(load, 60000)
    window.addEventListener('focus', load)
    window.addEventListener('tp:booking-flow', load)
    return () => { live = false; clearInterval(id); window.removeEventListener('focus', load); window.removeEventListener('tp:booking-flow', load) }
  }, [active])
  return active ? state : null
}
