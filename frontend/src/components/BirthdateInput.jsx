import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { isoOf, maskDate, parseDate, textOf, todayIso } from '../utils/birthdate'
import './BirthdateInput.css'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

// A birthdate the parent can either type (mm/dd/yyyy) or pick from a calendar with month and year dropdowns.
// value / onChange use 'YYYY-MM-DD'; onChange('') while the typed date is incomplete or not possible.
export default function BirthdateInput({ id, value, onChange, invalid, icon }) {
  const max = todayIso()
  const [text, setText] = useState(textOf(value))
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [view, setView] = useState({ y: 0, m: 0 })
  const box = useRef(null)
  const pop = useRef(null)

  // A value set from outside (a restored form) shows in the box.
  useEffect(() => { if (value && parseDate(text, max).iso !== value) setText(textOf(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined
    const off = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off)
    document.addEventListener('keydown', esc)
    pop.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [open])

  const typed = (e) => {
    const next = maskDate(e.target.value, text)
    setText(next)
    const { iso, error: why } = parseDate(next, max)
    // Complain while typing only once the year is complete.
    setError(!iso && /\/\d{4}$/.test(next) ? why : '')
    onChange(iso)
  }
  const blurred = () => {
    if (!text) { setError(''); return }
    const { iso, error: why } = parseDate(text, max)
    if (iso) setText(textOf(iso))
    setError(iso ? '' : why)
  }

  const toggle = () => {
    if (!open) {
      const [y, m] = (value || max).split('-').map(Number)
      setView({ y, m: m - 1 })
    }
    setOpen(!open)
  }
  const pick = (day) => {
    const iso = isoOf(view.y, view.m + 1, day)
    setText(textOf(iso)); setError(''); onChange(iso); setOpen(false)
  }
  const step = (n) => setView(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })
  const maxYear = Number(max.slice(0, 4))
  const first = new Date(view.y, view.m, 1).getDay()
  const days = new Date(view.y, view.m + 1, 0).getDate()

  return (
    <div className="bd" ref={box}>
      <div className="input-icon-wrap">
        {icon}
        <input
          id={id} type="text" inputMode="numeric" autoComplete="bday" placeholder="mm/dd/yyyy" maxLength={10}
          value={text} onChange={typed} onBlur={blurred} className={invalid || error ? 'err' : ''} aria-invalid={Boolean(invalid || error) || undefined}
        />
        <button type="button" className="bd-btn" onClick={toggle} aria-label="Open calendar" aria-haspopup="dialog" aria-expanded={open}><CalendarDays size={18} aria-hidden="true" /></button>
      </div>
      {error && <span className="field-err" role="alert">{error}</span>}
      {open && (
        <div className="bd-pop" role="dialog" aria-label="Choose birthdate" ref={pop}>
          <div className="bd-nav">
            <button type="button" onClick={() => step(-1)} disabled={view.y <= 1900 && view.m === 0} aria-label="Previous month"><ChevronLeft size={16} aria-hidden="true" /></button>
            <select aria-label="Month" value={view.m} onChange={(e) => setView((v) => ({ ...v, m: Number(e.target.value) }))}>
              {MONTHS.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
            <select aria-label="Year" value={view.y} onChange={(e) => setView((v) => ({ ...v, y: Number(e.target.value) }))}>
              {Array.from({ length: maxYear - 1899 }, (_, i) => maxYear - i).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" onClick={() => step(1)} disabled={isoOf(view.y, view.m + 1, days) >= max} aria-label="Next month"><ChevronRight size={16} aria-hidden="true" /></button>
          </div>
          <div className="bd-grid">
            {WEEK.map((w) => <span key={w} className="bd-wd">{w}</span>)}
            {Array.from({ length: first }, (_, i) => <span key={`e${i}`} />)}
            {Array.from({ length: days }, (_, i) => {
              const iso = isoOf(view.y, view.m + 1, i + 1)
              return (
                <button key={iso} type="button" className={`bd-day${iso === value ? ' on' : ''}${iso === max ? ' today' : ''}`} disabled={iso > max} aria-pressed={iso === value} aria-label={`${MONTHS[view.m]} ${i + 1}, ${view.y}`} onClick={() => pick(i + 1)}>{i + 1}</button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
