import { useCallback, useEffect, useRef, useState } from 'react'
import { ECHO_REACTIONS, POSES, REACTION_MS, poseUrl } from '../../games/echo/paoReactions'

const pick = (a) => a[Math.floor(Math.random() * a.length)]
const fill = (line, vars) => line.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : ''))

// Warm the browser cache so a pose never pops in late. (9 small images.)
let warmed = false
function warmPoses() {
  if (warmed || typeof Image === 'undefined') return
  warmed = true
  POSES.forEach((p) => { const i = new Image(); i.decoding = 'async'; i.src = poseUrl(p) })
}

// Drives Pao for the Echo game. Two kinds of reaction, both temporary overrides (nothing is saved):
//   fx   - a one-off (great, slower, hint ...) that lasts `ms`; the newest one wins, none are queued
//   hold - lasts as long as something is happening (a word is playing, it is the child's turn) until release()
export function useEchoPao(baseVars = {}) {
  const [fxState, setFx] = useState(null) // { key }
  const [held, setHeld] = useState(null) // { key }
  const [line, setLine] = useState('')
  const timer = useRef(null)
  const varsRef = useRef(baseVars)
  varsRef.current = baseVars
  useEffect(() => { warmPoses() }, [])

  const lineFor = useCallback((key, extra = {}) => {
    const def = ECHO_REACTIONS[key]
    return def ? fill(pick(def.lines), { ...varsRef.current, ...extra }) : ''
  }, [])
  const fx = useCallback((key, extra = {}, ms = REACTION_MS) => {
    const text = lineFor(key, extra)
    clearTimeout(timer.current)
    setFx({ key })
    setLine(text)
    timer.current = setTimeout(() => setFx(null), ms)
    return text
  }, [lineFor])
  const hold = useCallback((key, extra = {}, { withLine = true } = {}) => {
    const text = lineFor(key, extra)
    setHeld({ key })
    if (withLine && text) setLine(text)
    return text
  }, [lineFor])
  const release = useCallback(() => setHeld(null), [])
  const say = useCallback((text) => setLine(text), [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const key = fxState?.key || held?.key || 'ready'
  return { view: key, line, fx, hold, release, say, lineFor }
}

// Pao's picture for the current moment. `height` is a CSS length (the CSS decides it per screen size).
export function PaoStage({ view = 'ready', className = '' }) {
  const pose = ECHO_REACTIONS[view]?.pose || 'hello'
  return <img key={pose} className={`ec-pao ${className}`} src={poseUrl(pose)} alt="" draggable={false} aria-hidden="true" />
}

// The speech bubble. Always in the DOM (so screen readers get every change); empty text just hides it.
export function PaoBubble({ text }) {
  return <div className={`ec-bubble${text ? '' : ' empty'}`} role="status" aria-live="polite">{text}</div>
}
