import { useCallback, useEffect, useRef } from 'react'

// A signature canvas for mouse, touch and stylus (pointer events). Strokes are kept as fractions of the canvas width and
// height, so they are redrawn crisply when the container resizes or the phone rotates, and the signature keeps its shape.
//   strokes: Array<Array<[x, y]>>  (x, y between 0 and 1)       onChange(nextStrokes)
const INK = '#1a1a2e'
export const ASPECT = 4 // width : height of the exported PNG (600 x 150)

// Total length of the drawing in "pixels of a 400 x 100 box". A single dot or a tiny scribble stays far below the minimum.
export function strokeLength(strokes) {
  let sum = 0
  for (const s of strokes) for (let i = 1; i < s.length; i += 1) sum += Math.hypot((s[i][0] - s[i - 1][0]) * 400, (s[i][1] - s[i - 1][1]) * 100)
  return sum
}
export const MIN_SIGNATURE_LENGTH = 60
export const hasRealSignature = (strokes) => strokeLength(strokes) >= MIN_SIGNATURE_LENGTH

// Smooth path through the points (quadratic curves through the midpoints).
function paint(ctx, strokes, w, h, lineWidth) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineWidth = lineWidth
  for (const s of strokes) {
    if (!s.length) continue
    const p = s.map(([x, y]) => [x * w, y * h])
    if (p.length < 3) { ctx.beginPath(); ctx.arc(p[0][0], p[0][1], lineWidth / 2, 0, Math.PI * 2); ctx.fill(); if (p.length === 2) { ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); ctx.lineTo(p[1][0], p[1][1]); ctx.stroke() } continue }
    ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1])
    for (let i = 1; i < p.length - 1; i += 1) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2)
    ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]); ctx.stroke()
  }
}

// The PNG that is sent to the server (transparent background, 600 x 150).
export function strokesToPng(strokes) {
  const c = document.createElement('canvas'); c.width = 600; c.height = 150
  paint(c.getContext('2d'), strokes, 600, 150, 3.2)
  return c.toDataURL('image/png')
}
// A typed name rendered in a script font, for people who cannot draw.
export function nameToPng(name) {
  const c = document.createElement('canvas'); c.width = 600; c.height = 150
  const ctx = c.getContext('2d')
  ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'
  let size = 72
  const font = (s) => `italic ${s}px "Segoe Script", "Brush Script MT", "Snell Roundhand", cursive`
  ctx.font = font(size)
  while (ctx.measureText(name).width > 560 && size > 24) { size -= 4; ctx.font = font(size) }
  ctx.fillText(name, 300, 75)
  return c.toDataURL('image/png')
}

export default function SignatureCanvas({ strokes, onChange, disabled = false }) {
  const wrap = useRef(null)
  const canvas = useRef(null)
  const live = useRef(null) // the stroke being drawn
  const strokesRef = useRef(strokes); strokesRef.current = strokes

  const redraw = useCallback(() => {
    const c = canvas.current, box = wrap.current
    if (!c || !box) return
    const w = box.clientWidth, h = box.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    const ctx = c.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    paint(ctx, live.current ? [...strokesRef.current, live.current] : strokesRef.current, w, h, 2.6)
  }, [])

  useEffect(() => { redraw() }, [strokes, redraw])
  useEffect(() => {
    const box = wrap.current
    if (!box || typeof ResizeObserver === 'undefined') { window.addEventListener('resize', redraw); return () => window.removeEventListener('resize', redraw) }
    const ro = new ResizeObserver(redraw); ro.observe(box)
    return () => ro.disconnect()
  }, [redraw])

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]
  }
  const down = (e) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    canvas.current.setPointerCapture?.(e.pointerId)
    live.current = [point(e)]
    redraw()
  }
  const move = (e) => {
    if (!live.current) return
    e.preventDefault()
    const events = e.nativeEvent.getCoalescedEvents ? e.nativeEvent.getCoalescedEvents() : [e.nativeEvent]
    const r = canvas.current.getBoundingClientRect()
    for (const ev of events.length ? events : [e.nativeEvent]) live.current.push([Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))])
    redraw()
  }
  const up = (e) => {
    if (!live.current) return
    const done = live.current
    live.current = null
    try { canvas.current.releasePointerCapture?.(e.pointerId) } catch { /* already released */ }
    onChange([...strokesRef.current, done])
  }

  return (
    <div ref={wrap} className="sn-pad" style={{ aspectRatio: undefined }}>
      <canvas ref={canvas} className="sn-canvas" role="img" aria-label="Signature area. Draw with your mouse, finger or stylus." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <span className="sn-baseline" aria-hidden="true" />
      {strokes.length === 0 && <span className="sn-hint" aria-hidden="true">Sign above the line</span>}
    </div>
  )
}
