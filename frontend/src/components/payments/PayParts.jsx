import { useState } from 'react'

// The pieces of the minimal GCash / Maya QR payment window, shared by the patient's booking payment (CheckoutModal) and
// the owner's subscription payment (PlatformPaymentModal). Only the data differs: the booking reads the clinic's
// payment_methods, the subscription reads TherapyPro's platform_payment_methods. Styles: CheckoutModal.css (prefix ck-).
export const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const mmss = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

// GCash blue, Maya green. No logos.
export const METHOD_STYLE = {
  gcash: { dot: '#1D6BE8', tint: '#E4EDFC', line: 'Scan QR with GCash' },
  maya: { dot: '#12A66A', tint: '#E1F4EA', line: 'Scan QR with Maya' },
}
export const STEP_LABELS = ['Pay', 'Confirm payment']

const svg = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }
export const CheckIcon = ({ size = 13, w = 3.4 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth={w} {...svg} aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>)
export const XIcon = ({ size = 20 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2.4" {...svg} aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>)
export const ClockIcon = ({ size = 16 }) => (<svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2" {...svg} aria-hidden="true"><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></svg>)

// "1 Pay —— 2 Confirm payment"
export function StepHeader({ current, labels = STEP_LABELS }) {
  return (
    <ol className="ck-steps" aria-label="Payment steps">
      {labels.map((l, i) => {
        const done = i < current
        const active = i === current
        return (
          <li key={l} className="ck-step" aria-current={active ? 'step' : undefined}>
            <span className={`ck-step-num ${done || active ? 'on' : ''}`}>{done ? <CheckIcon size={12} /> : i + 1}</span>
            <span className={`ck-step-label ${active ? 'active' : ''}`}>{l}{done && <span className="sr-only"> (done)</span>}</span>
            {i < labels.length - 1 && <span className="ck-step-line" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

// Left panel: AMOUNT TO PAY, FOR, ITEM / QTY / PRICE, Total. `amount` is in pesos.
export function PaySummary({ amount, forLabel, detail, itemLabel, qty = 1 }) {
  const shown = amount == null ? '—' : peso(amount)
  return (
    <aside className="ck-left" aria-label="Payment summary">
      <div>
        <div className="ck-eyebrow">Amount to pay</div>
        <div className="ck-amount">{shown}</div>
      </div>
      <div>
        <div className="ck-eyebrow">For</div>
        <div className="ck-for-text">{forLabel}</div>
        {detail && <div className="ck-detail">{detail}</div>}
      </div>
      <table className="ck-items">
        <thead><tr><th scope="col">Item</th><th scope="col" className="q">Qty</th><th scope="col" className="p">Price</th></tr></thead>
        <tbody><tr><td>{itemLabel}</td><td className="q">{qty}</td><td className="p">{shown}</td></tr></tbody>
      </table>
      <div className="ck-total"><span>Total</span><strong>{shown}</strong></div>
    </aside>
  )
}

// "Choose how to pay": one tile per enabled method (a single method fills the row). GCash first, picked by default.
export function MethodTiles({ methods, value, onChange, disabled }) {
  return (
    <div className={`ck-tiles${methods.length === 1 ? ' one' : ''}`} role="radiogroup" aria-label="Payment method">
      {methods.map((m) => {
        const on = value === m.type
        const st = METHOD_STYLE[m.type] || METHOD_STYLE.gcash
        return (
          <button
            key={m.type} type="button" role="radio" aria-checked={on} disabled={disabled}
            className={`ck-tile${on ? ' on' : ''}`} onClick={() => onChange(m.type)}
          >
            <span className="ck-tile-icon" style={{ background: st.tint }}><span className="ck-dot" style={{ background: st.dot }} aria-hidden="true" /></span>
            <span className="ck-tile-check" aria-hidden="true">{on && <CheckIcon size={13} />}</span>
            <span className="ck-tile-name">{m.label}</span>
            <span className="ck-tile-line">{st.line.replace(/GCash|Maya/, m.label)}</span>
          </button>
        )
      })}
    </div>
  )
}

// One QR card: the QR (border in the method colour), SEND EXACTLY + amount, masked account name, ONE helper sentence.
export function QrCard({ method, label, qrUrl, accountName, amount, alt }) {
  const [broken, setBroken] = useState(false)
  const st = METHOD_STYLE[method] || METHOD_STYLE.gcash
  return (
    <div className="ck-qrcard" role="group" aria-label={`${label} QR code`}>
      <div className="ck-qr" style={{ borderColor: st.dot }}>
        {qrUrl && !broken
          ? <img key={qrUrl} src={qrUrl} alt={alt || `${label} QR code`} onError={() => setBroken(true)} />
          : <span className="ck-qr-empty">{broken ? 'The QR code could not be loaded.' : 'Loading…'}</span>}
      </div>
      <div className="ck-qr-info">
        <div className="ck-eyebrow">Send exactly</div>
        <div className="ck-send">{peso(amount)}</div>
        {accountName && (<><div className="ck-account-label">Account name</div><div className="ck-account">{accountName}</div></>)}
        <p className="ck-help">Scan with {label}, send the exact amount, then keep your receipt.</p>
      </div>
    </div>
  )
}

export function HoldLine({ text, ms }) {
  return (
    <div className="ck-timer" role="timer" aria-live="off">
      <ClockIcon />
      <span>{ms == null ? 'Holding your slot…' : <>{text} <b>{mmss(ms)}</b></>}</span>
    </div>
  )
}
