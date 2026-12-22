import { useEffect, useRef } from 'react'
import { EchoPicture } from './echoArt'
import { ECHO_ART } from '../../games/echo/paoReactions'

// ─── Echo Mountain scenery: lavender-to-peach sky, glowing sun with echo rings, layered mountains, pines, purple ground ───
// One SVG anchored to the bottom (xMidYMax slice) so the ground always hugs the bottom edge on any screen shape.
// Decorative only. The echo rings and the sun glow stop under prefers-reduced-motion (see echo.css).

const Pine = ({ x, y, s = 1, fill = '#4A3596' }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`} fill={fill}>
    <path d="M0 -92L22 -52H9L30 -18H11L36 18H-36L-11 -18H-30L-9 -52H-22Z" />
    <rect x="-5" y="18" width="10" height="14" rx="2" fill="#2F2273" />
  </g>
)

export function EcScene() {
  return (
    <div className="ec-scene" aria-hidden="true">
      <div className="ec-sun-wrap">
        <i className="ec-ring" /><i className="ec-ring r2" /><i className="ec-ring r3" />
        <span className="ec-sun" />
      </div>
      <svg className="ec-land" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMax slice" focusable="false">
        <defs>
          <linearGradient id="ec-ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7152BE" /><stop offset="1" stopColor="#4B3490" /></linearGradient>
        </defs>
        <path d="M0 760V560L160 450L300 540L470 400L650 560L820 430L1000 550L1180 410L1320 520L1440 470V760Z" fill="#CDBDF0" />
        <path d="M470 400L430 440L470 428L505 452ZM820 430L785 470L822 456L858 478ZM1180 410L1145 450L1182 438L1216 462Z" fill="#EDE4FB" opacity=".85" />
        <path d="M0 760V620L200 520L380 620L560 500L760 630L960 530L1160 640L1300 560L1440 620V760Z" fill="#A98FE2" />
        <path d="M0 770C220 690 470 700 720 735C970 770 1200 700 1440 725V780H0Z" fill="#8A6AD0" />
        <Pine x={90} y={742} s={1.15} /><Pine x={170} y={752} s={0.8} /><Pine x={250} y={745} s={0.95} />
        <Pine x={1180} y={745} s={0.95} /><Pine x={1265} y={738} s={1.2} /><Pine x={1350} y={750} s={0.85} /><Pine x={1415} y={742} s={1.05} />
        <rect x="0" y="735" width="1440" height="170" fill="url(#ec-ground)" />
        <path d="M0 735C300 722 540 740 760 732C1000 724 1220 742 1440 730V748H0Z" fill="#8A6AD0" opacity=".55" />
      </svg>
    </div>
  )
}

// A word's picture: the new illustrated PNG when there is one, the existing drawn art for the others.
const WORD_IMG = { window: 'window', butterfly: 'butterfly', elephant: 'elephant', banana: 'banana', strawberry: 'strawberry', 'big dog': 'dog' }
export function WordPic({ word, size = 120 }) {
  const file = WORD_IMG[word]
  if (file) return <img className="ec-wordimg" src={`${ECHO_ART}/words/${file}.png`} alt="" draggable={false} aria-hidden="true" />
  return <EchoPicture word={word} size={size} />
}

// Modal: white card, dimmed mountain behind. Esc closes; Tab stays inside the card.
export function EcModal({ onClose, width = 780, label, className = '', children }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    const prev = document.activeElement
    el?.querySelector('[data-autofocus], button')?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') { onClose?.(); return }
      if (e.key !== 'Tab' || !el) return
      const f = [...el.querySelectorAll('button:not([disabled]), input, [tabindex]:not([tabindex="-1"])')]
      if (!f.length) return
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus() }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); try { prev?.focus?.() } catch { /* ignore */ } }
  }, [onClose])
  return (
    <div className="ec-overlay" role="dialog" aria-modal="true" aria-label={label}>
      <div ref={ref} className={`ec-modal ${className}`} style={{ width: `min(94vw, ${width}px)` }}>{children}</div>
    </div>
  )
}

// ─── Icons (inline SVG, no emoji) ───────────────────────────────────────────────

export function TurtleIcon({ size = 28 }) {
  return (
    <svg width={size} height={size * 0.72} viewBox="0 0 64 46" aria-hidden="true">
      <ellipse cx="18" cy="38" rx="7" ry="5" fill="#5FBF7A" stroke="#2F8F55" strokeWidth="2" /><ellipse cx="42" cy="38" rx="7" ry="5" fill="#5FBF7A" stroke="#2F8F55" strokeWidth="2" />
      <circle cx="54" cy="24" r="8.5" fill="#7ED494" stroke="#2F8F55" strokeWidth="2" /><circle cx="57" cy="22" r="1.8" fill="#1B3B2A" />
      <path d="M6 36C6 14 18 6 31 6C44 6 54 14 54 36z" fill="#34A56A" stroke="#1F7A4A" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M31 6L24 16L31 26L38 16zM24 16L12 18M38 16L50 18M31 26L31 36" fill="none" stroke="#1F7A4A" strokeWidth="1.8" opacity=".7" />
      <path d="M31 6L24 16L31 26L38 16z" fill="#5FD08C" />
    </svg>
  )
}

const I = ({ size = 22, children, sw = 2.4 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
export const ArrowLeft = (p) => <I {...p}><path d="M19 12H5M11 18l-6-6 6-6" /></I>
export const ArrowRight = (p) => <I {...p}><path d="M5 12h14M13 6l6 6-6 6" /></I>
export const Chevron = (p) => <I {...p}><path d="M9 6l6 6-6 6" /></I>
export const CheckI = (p) => <I {...p} sw={3}><path d="M5 13l4 4L19 7" /></I>
export const Replay = (p) => <I {...p}><path d="M4 12a8 8 0 1 0 3-6.2" /><path d="M4 4v5h5" /></I>
export const Speaker = (p) => <I {...p}><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="M17 8a5 5 0 0 1 0 8" /><path d="M19.5 5.5a9 9 0 0 1 0 13" /></I>
export const Mic = (p) => <I {...p}><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></I>
export const Play = (p) => <I {...p}><path d="M8 5.5v13l11-6.5-11-6.5Z" /></I>
export const Home = (p) => <I {...p}><path d="M4 11l8-7 8 7v9H4z" /></I>
export const Clock = (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>
export const Bars = (p) => <I {...p}><path d="M5 20V10M12 20V4M19 20v-7" /></I>
export const StarI = ({ size = 24, className = '', filled = true }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.6 6.1 20.6l1.3-6.6-4.9-4.6 6.6-.8L12 2.5Z" /></svg>
)
