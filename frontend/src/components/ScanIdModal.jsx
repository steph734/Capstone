import { useEffect, useRef, useState } from 'react'
import { BarcodeScanner } from 'react-barcode-scanner'
// ZBar-wasm polyfill for the Barcode Detection API — see
// https://reactbarcodescanner.vercel.app/docs/install. Picked over the
// alternative ZXing polyfill because it's ~1/4 the wasm payload and covers
// the code_128 + qr_code formats a staff badge actually uses.
import 'react-barcode-scanner/polyfill'
import { formatManilaTime } from '../utils/manilaTime'
import './ScanIdModal.css'
import { saveLocal, listDocs } from '../offline/repo'
import { isConnectionError } from '../offline/connection'

// Two scans of the same badge this close together are one accidental double scan (same rule as the server).
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000

// /api/attendance/scan lives in this app's own Vercel serverless functions
// (frontend/api/_lib/routes/attendance-scan.js), not the separate Express
// dev backend — so this calls same-origin rather than going through
// utils/api.js's apiPost (which targets VITE_API_URL / localhost:5000).
async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `POST ${path} failed: ${res.status}`)
    err.reason = data.reason || null
    throw err
  }
  return data
}

// Restricting formats (vs. every format the detector supports) keeps the
// scan loop cheap and avoids false positives from unrelated codes in frame.
// Mirrors the server rule (api/_lib/routes/attendance-scan.js): only BrickPath cards.
const BRICKPATH_CODE = /^BRICKPATH-[A-Z]-\d{4,10}$/
// Decoders can leave stray whitespace, control or zero-width characters around a code.
// eslint-disable-next-line no-control-regex
const cleanCode = (v) => String(v || '').replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff\s]+/g, '').toUpperCase()
const INVALID_MESSAGE = 'Invalid ID card. Please try another ID card.'

const SCAN_OPTIONS = { formats: ['code_128', 'qr_code'], delay: 350 }

function ScanBadgeIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8V6a2 2 0 0 1 2-2h2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v2" />
      <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
      <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M4 12h16" />
    </svg>
  )
}
function ClockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  )
}
function CameraOffIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 2l20 20" />
      <path d="M9.5 5h5l1 1.6H17a2 2 0 0 1 2 2V16" />
      <path d="M4 8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h11" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

// 'starting'  — camera permission requested / stream not yet playing
// 'scanning'  — live feed, decoding every frame
// 'checking'  — a barcode was decoded, awaiting the backend lookup
// 'not-found' — decoded fine, but no employee matches that badge
// 'duplicate' — already timed in/out (within the cooldown, or the day is done)
// 'invalid'   — decoded fine, but it isn't a BrickPath-issued badge at all
// 'denied'    — camera permission was refused
// 'no-camera' — no camera device is available on this machine
//
// On a successful scan this modal closes itself (calling onClose) right
// after handing the result to onLogged — the "attendance logged" confirmation
// is a separate popup (AttendanceConfirmModal) the parent shows once the
// camera/scanner is fully torn down, not a phase rendered in here.
// findStaff(code) is optional: it looks the badge up in the staff list already on screen, so the
// confirmation can show a name even with no connection.
function ScanIdModal({ onClose, onLogged, findStaff }) {
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const [phase, setPhase] = useState('starting')
  const [notFoundCode, setNotFoundCode] = useState('')
  const [scanKey, setScanKey] = useState(0)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  // Resets for every (re)try. The library doesn't expose a "camera is now
  // playing" callback, so as a fallback we assume streaming has started if
  // no error shows up shortly — the video itself is already visible either
  // way, this only affects how long the "Starting camera…" caption lingers.
  useEffect(() => {
    setPhase('starting')
    setNotFoundCode('')
    busyRef.current = false
    const fallback = setTimeout(() => {
      setPhase((p) => (p === 'starting' ? 'scanning' : p))
    }, 1200)
    return () => clearTimeout(fallback)
  }, [scanKey])

  const handleCapture = (barcodes) => {
    if (busyRef.current || !barcodes?.length) return
    // A camera pointed at a screen often decodes several symbols per frame (some of
    // them stray fragments), so look at every one and take the first real BrickPath code.
    const reads = barcodes.map((b) => cleanCode(b.rawValue)).filter(Boolean)
    if (!reads.length) return
    const code = reads.find((r) => BRICKPATH_CODE.test(r)) || reads[0]

    busyRef.current = true
    // Anything that isn't a BrickPath card code (national ID QR, other barcodes…)
    // is rejected on the spot, without calling the server.
    if (!BRICKPATH_CODE.test(code)) {
      console.debug('Rejected scan:', code)
      setNotFoundCode(INVALID_MESSAGE)
      setPhase('invalid')
      setTimeout(() => {
        if (!mountedRef.current) return
        busyRef.current = false
        setPhase('scanning')
      }, 2200)
      return
    }
    setPhase('checking')
    apiPost('/api/attendance/scan', { employee_id: code })
      .then((data) => {
        if (!mountedRef.current) return
        onLogged?.(data)
        onClose?.()
      })
      .catch(async (apiErr) => {
        if (!mountedRef.current) return
        // No connection: keep the scan on this device. The server logs it, with the real scan time, when we are back online.
        if (isConnectionError(apiErr)) {
          try {
            const dup = (await listDocs('attendanceScans')).find((s) => s.code === code && s.syncStatus === 'pending' && Date.now() - Date.parse(s.scanned_at) < DUPLICATE_WINDOW_MS)
            if (dup) {
              setNotFoundCode('This badge was just scanned. Please wait a moment before scanning it again.')
              setPhase('duplicate')
            } else {
              const scannedAt = new Date().toISOString()
              await saveLocal('attendanceScans', { code, scanned_at: scannedAt }, 'create')
              const staff = findStaff?.(code.replace(/^BRICKPATH-/, ''))
              if (!mountedRef.current) return
              onLogged?.({ queued: true, name: staff?.name || 'Staff member', initials: staff?.initials, specialty: staff?.specialty || staff?.position || '', branch: staff?.branch || '', type: 'Saved offline', loggedAt: scannedAt })
              onClose?.()
              return
            }
          } catch { setNotFoundCode('Could not save this scan on the device.'); setPhase('not-found') }
          setTimeout(() => { if (!mountedRef.current) return; busyRef.current = false; setPhase('scanning') }, 2200)
          return
        }
        const nextPhase = apiErr.reason === 'duplicate' || apiErr.reason === 'completed'
          ? 'duplicate'
          : apiErr.reason === 'invalid_badge' || apiErr.reason === 'inactive_badge'
            ? 'invalid'
            : 'not-found'
        setNotFoundCode(apiErr.message || `No staff member matches badge "${code}".`)
        setPhase(nextPhase)
        // Give the owner a moment to read the message, then let the
        // still-running camera try again on the next held-up badge.
        setTimeout(() => {
          if (!mountedRef.current) return
          busyRef.current = false
          setPhase('scanning')
        }, 2200)
      })
  }

  const handleCameraError = (err) => {
    if (!mountedRef.current) return
    console.error('camera start error:', err)
    setPhase(err?.name === 'NotFoundError' ? 'no-camera' : 'denied')
  }

  const retryCamera = () => {
    setScanKey((k) => k + 1)
  }

  const showCamera = phase === 'starting' || phase === 'scanning' || phase === 'checking' || phase === 'not-found' || phase === 'duplicate' || phase === 'invalid'
  const showPermissionError = phase === 'denied' || phase === 'no-camera'
  const scanningPaused = phase === 'checking' || phase === 'not-found' || phase === 'duplicate' || phase === 'invalid'
  const isWarnPhase = phase === 'duplicate'

  return (
    <div className="sim-backdrop" onClick={onClose}>
      <div className="sim-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sim-body">
          <div className="sim-top">
            <div className="sim-icon-badge"><ScanBadgeIcon /></div>
            <div className="sim-live-clock">
              <ClockIcon />
              {formatManilaTime(now, { second: '2-digit' })}
            </div>
            <button className="sim-close" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <h3 className="sim-title">Scan ID to log attendance</h3>
          <p className="sim-sub">Point the barcode on a BrickPath staff ID card at the camera.</p>

          {showCamera && (
            <>
              <div className="sim-video-wrap">
                <BarcodeScanner
                  key={scanKey}
                  className="sim-video"
                  options={SCAN_OPTIONS}
                  paused={scanningPaused}
                  onCapture={handleCapture}
                  onCameraError={handleCameraError}
                />
                {phase !== 'starting' && <div className="sim-target-box" />}
                {phase === 'starting' && (
                  <div className="sim-video-overlay">Starting camera…</div>
                )}
              </div>

              <div className={`sim-status ${phase === 'not-found' || phase === 'invalid' ? 'error' : isWarnPhase ? 'warn' : ''}`}>
                <span className={`sim-status-dot ${phase === 'not-found' || phase === 'invalid' ? 'error' : isWarnPhase ? 'warn' : ''}`} />
                {phase === 'starting' && 'Connecting to camera…'}
                {phase === 'scanning' && 'Waiting for scan…'}
                {phase === 'checking' && 'Checking badge…'}
                {(phase === 'not-found' || phase === 'duplicate' || phase === 'invalid') && notFoundCode}
              </div>
            </>
          )}

          {showPermissionError && (
            <>
              <div className="sim-video-wrap sim-video-wrap-error">
                <CameraOffIcon />
              </div>
              <div className="sim-status error centered">
                {phase === 'denied'
                  ? "Camera access was denied. Allow camera permissions for this site, then try again."
                  : 'No camera was found on this device. Connect a webcam and try again.'}
              </div>
              <button type="button" className="sim-retry-btn" onClick={retryCamera}>Try again</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default ScanIdModal
