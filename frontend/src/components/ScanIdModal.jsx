import { useEffect, useRef, useState } from 'react'
import { BarcodeScanner } from 'react-barcode-scanner'
// ZBar-wasm polyfill for the Barcode Detection API (see react-barcode-scanner docs): code_128 + qr_code cover a staff badge.
import 'react-barcode-scanner/polyfill'
import { formatManilaTime, formatManilaDate } from '../utils/manilaTime'
import { saveLocal, listDocs } from '../offline/repo'
import { isConnectionError } from '../offline/connection'
import { speakPao, stopPaoVoice } from '../utils/paoVoice'
import { BRICKPATH_CODE, MOMENTS, POSE_BASE, ERROR_RESET_MS, HAND_SHARE, autoCloseMs, describeResult, skinShare } from './scanId/scanLogic'
import './scanId/scanId.css'

// Two scans of the same badge this close together are one accidental double scan (same rule as the server).
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000
const SCAN_OPTIONS = { formats: ['code_128', 'qr_code'], delay: 350 }
// Decoders can leave stray whitespace, control or zero-width characters around a code.
// eslint-disable-next-line no-control-regex
const cleanCode = (v) => String(v || '').replace(/[\u0000-\u001f\u007f​-‍﻿\s]+/g, '').toUpperCase()

// /api/attendance/scan runs in this app's own serverless functions, so this calls same-origin.
async function apiPost(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) { const err = new Error(data.error || `POST ${path} failed: ${res.status}`); err.reason = data.reason || null; throw err }
  return data
}

const initialsOf = (name) => (name || '').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?'
const CORNERS = ['tl', 'tr', 'bl', 'br']

function CardArt() {
  return (
    <svg className="sid-art" viewBox="0 0 160 110" aria-hidden="true"><rect x="6" y="14" width="148" height="86" rx="10" fill="#c9cdd9" stroke="#e5e8f0" strokeWidth="3" transform="rotate(-6 80 57)" /><rect x="20" y="30" width="44" height="40" rx="5" fill="#9aa1b5" transform="rotate(-6 80 57)" /><g stroke="#9aa1b5" strokeWidth="6" strokeLinecap="round" transform="rotate(-6 80 57)"><path d="M78 36h60M78 52h60M78 68h60" /></g></svg>
  )
}

// Scan ID: live clock, camera, Pao with a speech bubble, and the result card. Closing stops the camera.
// findStaff(code) is optional: it looks the badge up in the staff list already on screen, so an offline scan can still show a name.
export default function ScanIdModal({ onClose, onLogged, findStaff }) {
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const wrapRef = useRef(null)
  const lastDecodeRef = useRef(0)
  const handCount = useRef(0)
  const timers = useRef([])
  const [view, setView] = useState('starting') // starting | wait | not_id | wrong_id | notice | checking | result | denied | no-camera
  const [notice, setNotice] = useState('')
  const [desc, setDesc] = useState(null)
  const [data, setData] = useState(null)
  const [scanKey, setScanKey] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const [aloud, setAloud] = useState(() => { try { return localStorage.getItem('scanReadAloud') === '1' } catch { return false } })

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id }
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; timers.current.forEach(clearTimeout); stopPaoVoice() } }, [])
  // The clock ticks every second in clinic time; cleared when the modal closes.
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id) }, [])
  useEffect(() => { const onKey = (e) => { if (e.key === 'Escape') onClose?.() }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey) }, [onClose])

  useEffect(() => {
    setView('starting'); busyRef.current = false
    const t = setTimeout(() => setView((v) => (v === 'starting' ? 'wait' : v)), 1200)
    return () => clearTimeout(t)
  }, [scanKey])

  const backToWait = () => later(() => { if (!mountedRef.current) return; busyRef.current = false; setView('wait') }, ERROR_RESET_MS)
  const fail = (v, text = '') => { busyRef.current = true; setNotice(text); setView(v); backToWait() }

  // A hand or face filling the middle of the picture, with no barcode read: "not an ID". Frames are only looked at in memory, never kept.
  useEffect(() => {
    if (view !== 'wait') return undefined
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const id = setInterval(() => {
      const video = wrapRef.current?.querySelector('video')
      if (!ctx || !video || video.readyState < 2 || busyRef.current) return
      if (Date.now() - lastDecodeRef.current < 1500) { handCount.current = 0; return }
      try {
        ctx.drawImage(video, 0, 0, 64, 48)
        const px = ctx.getImageData(0, 0, 64, 48).data
        handCount.current = skinShare(px, 64, 48) > HAND_SHARE ? handCount.current + 1 : 0
        if (handCount.current >= 2) { handCount.current = 0; fail('not_id') }
      } catch { /* a frame could not be read: skip it */ }
    }, 600)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  const show = (d, raw) => {
    const dsc = describeResult(d)
    setData(d); setDesc(dsc); setView('result')
    onLogged?.(raw || d)
    const ms = autoCloseMs(dsc)
    if (ms) later(() => onClose?.(), ms)
  }

  const handleCapture = (barcodes) => {
    if (busyRef.current || !barcodes?.length) return
    const reads = barcodes.map((b) => cleanCode(b.rawValue)).filter(Boolean)
    if (!reads.length) return
    lastDecodeRef.current = Date.now()
    const code = reads.find((r) => BRICKPATH_CODE.test(r)) || reads[0]
    busyRef.current = true
    // Anything that is not a BrickPath card code (national ID, school ID, product barcode...) is rejected here, with no record made.
    if (!BRICKPATH_CODE.test(code)) { fail('wrong_id'); return }
    setView('checking')
    apiPost('/api/attendance/scan', { employee_id: code })
      .then((res) => { if (mountedRef.current) show(res) })
      .catch(async (err) => {
        if (!mountedRef.current) return
        if (isConnectionError(err)) {
          try {
            const dup = (await listDocs('attendanceScans')).find((s) => s.code === code && s.syncStatus === 'pending' && Date.now() - Date.parse(s.scanned_at) < DUPLICATE_WINDOW_MS)
            if (dup) { fail('notice', 'This badge was just scanned. Please wait a moment.'); return }
            const scannedAt = new Date().toISOString()
            await saveLocal('attendanceScans', { code, scanned_at: scannedAt }, 'create')
            const staff = findStaff?.(code.replace(/^BRICKPATH-/, ''))
            if (!mountedRef.current) return
            const name = staff?.name || 'Staff member'
            const queued = { queued: true, name, initials: staff?.initials, specialty: staff?.specialty || staff?.position || '', branch: staff?.branch || '', type: 'Saved offline', loggedAt: scannedAt }
            setData({ employee: { name, initials: queued.initials || initialsOf(name), specialty: queued.specialty }, time: scannedAt, action: 'in' })
            setDesc({ pose: 'pao-scan-wait', text: 'Saved. It will be logged when you are back online.', tone: 'warn', chip: 'Saved offline', alerts: [], label: 'Scan' })
            setView('result'); onLogged?.(queued)
            later(() => onClose?.(), 5000)
          } catch { fail('notice', 'Could not save this scan on the device.') }
          return
        }
        if (err.reason === 'not_clinic_id' || err.reason === 'invalid_badge') fail('wrong_id')
        else if (err.reason === 'inactive_badge') fail('wrong_id', err.message)
        else fail('notice', err.message || 'Could not log this scan.')
      })
  }

  const handleCameraError = (err) => {
    if (!mountedRef.current) return
    setView(err?.name === 'NotFoundError' ? 'no-camera' : 'denied')
  }

  // What Pao says and which pose, for the current view.
  const m = view === 'result' ? desc : view === 'not_id' ? MOMENTS.not_id : view === 'wrong_id' ? MOMENTS.wrong_id : view === 'notice' ? { pose: 'pao-scan-warn', text: notice, frame: 'warn', label: 'Already logged' } : MOMENTS.wait
  const bubble = view === 'wrong_id' && notice ? notice : m.text
  const tone = view === 'result' ? m.tone : view === 'not_id' || view === 'wrong_id' ? 'bad' : view === 'notice' ? 'warn' : 'ok'
  useEffect(() => { if (aloud && bubble && view !== 'starting') speakPao(bubble, { pitch: 1.3, rate: 1 }) }, [bubble, view, aloud])
  const toggleAloud = () => { setAloud((a) => { const n = !a; try { localStorage.setItem('scanReadAloud', n ? '1' : '0') } catch { /* storage blocked */ } if (!n) stopPaoVoice(); return n }) }

  const camera = view === 'starting' || view === 'wait' || view === 'not_id' || view === 'wrong_id' || view === 'notice' || view === 'checking'
  const frame = view === 'not_id' || view === 'wrong_id' ? 'bad' : view === 'notice' ? 'warn' : 'ok'
  const label = view === 'not_id' ? 'Hand detected' : view === 'wrong_id' ? 'Not a BrickPath ID' : view === 'notice' ? 'Already logged' : view === 'checking' ? 'Checking ID' : view === 'starting' ? 'Starting camera' : 'Camera preview'
  const emp = data?.employee

  return (
    <div className="sid-backdrop" onClick={onClose}>
      <div className="sid-modal" role="dialog" aria-modal="true" aria-label="Scan ID" onClick={(e) => e.stopPropagation()}>
        <div className="sid-head">
          <div className="sid-titles"><h2>Scan ID</h2><p>Hold the staff ID card barcode in the frame.</p></div>
          <div className="sid-clock" aria-label="Clinic time">
            <span>{formatManilaDate(now, { weekday: 'short' })}</span>
            <b>{formatManilaTime(now, { second: '2-digit' })}</b>
          </div>
          <button type="button" className="sid-x" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {(camera || view === 'result') && (
          <div ref={wrapRef} className={`sid-stage ${view === 'result' ? 'done' : ''}`}>
            {camera && <BarcodeScanner key={scanKey} className="sid-video" options={SCAN_OPTIONS} paused={view !== 'wait' && view !== 'starting'} onCapture={handleCapture} onCameraError={handleCameraError} />}
            {camera && (
              <div className={`sid-frame ${frame}`} aria-hidden="true">
                {CORNERS.map((c) => <i key={c} className={c} />)}
                {view === 'wait' && <span className="sid-line" />}
                {view === 'not_id' && <span className="sid-hand">✋</span>}
                {view === 'wrong_id' && <CardArt />}
              </div>
            )}
            {view === 'result' && <div className="sid-ok" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#2fa24f" /><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>}
            <span className={`sid-chip ${view === 'result' ? 'dark' : frame === 'bad' ? 'bad' : ''}`}>{view === 'result' ? 'ID read' : label}</span>
          </div>
        )}

        {(view === 'denied' || view === 'no-camera') && (
          <div className="sid-perm" role="alert">
            <b>{view === 'denied' ? 'The camera is blocked' : 'No camera found'}</b>
            <p>{view === 'denied' ? 'Click the camera icon in the address bar, choose Allow, then press Try again.' : 'Connect a webcam, then press Try again.'}</p>
            <button type="button" className="sid-retry" onClick={() => setScanKey((k) => k + 1)}>Try again</button>
          </div>
        )}

        {view === 'result' && emp && (
          <div className={`sid-card ${m.tone === 'good' ? 'good' : 'warn'}`}>
            <span className="sid-av" aria-hidden="true">{emp.initials || initialsOf(emp.name)}</span>
            <div className="sid-who"><b>{emp.name}</b><small>{emp.specialty || 'Staff'}</small></div>
            <div className="sid-when"><b>{m.label} {formatManilaTime(data.time)}</b><span className={`sid-status ${m.tone === 'good' ? 'good' : 'warn'}`}><span aria-hidden="true">{m.tone === 'good' ? '✓' : '⚠'}</span> {m.chip}</span></div>
          </div>
        )}
        {view === 'result' && m.alerts.map((a) => (
          <div key={a.kind} className={`sid-alert ${a.kind}`} role="alert">
            <span aria-hidden="true">{a.kind === 'late' ? '⏰' : '⚠️'}</span>
            <div><b>{a.title}</b><p>{a.body}</p></div>
          </div>
        ))}

        <div className="sid-pao">
          <img src={`${POSE_BASE}${m.pose}.png`} alt="" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
          <div className={`sid-bubble ${tone}`} aria-live="polite">{bubble}</div>
          <button type="button" className="sid-aloud" onClick={toggleAloud} aria-pressed={aloud} aria-label={aloud ? 'Turn off read aloud' : 'Read Pao aloud'}>{aloud ? '🔊' : '🔈'}</button>
        </div>
      </div>
    </div>
  )
}
