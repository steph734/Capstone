// "Your clinic" on Patient Home (mockup 354). Everything comes from the branch record (api/_lib/clinicAddress.js):
// name, address lines, optional map pin, and phone / hours only when the branch has them.
import { useEffect, useState } from 'react'
import { Clock, Copy, MapPin, Navigation, Phone } from 'lucide-react'

// lat/lng -> OpenStreetMap embed with a pin; otherwise the drawn map with the pin and the street label. Never a blank box.
function ClinicMap({ c }) {
  if (c.lat != null && c.lng != null) {
    const d = 0.004
    const src = `https://www.openstreetmap.org/export/embed.html?bbox=${c.lng - d}%2C${c.lat - d}%2C${c.lng + d}%2C${c.lat + d}&layer=mapnik&marker=${c.lat}%2C${c.lng}`
    return <iframe className="ph-map ph-map-live" title={`Map of ${c.name}`} src={src} loading="lazy" referrerPolicy="no-referrer" />
  }
  const label = (c.name || '').split(/\s+/)[0]
  return (
    <svg className="ph-map" viewBox="0 0 600 220" role="img" aria-label={`Map illustration for ${c.name}`}>
      <rect width="600" height="220" fill="#e4efe9" />
      <path d="M0 150 C130 120 220 190 330 150 S500 95 600 120" fill="none" stroke="#fff" strokeWidth="20" />
      <path d="M0 40 L600 28" stroke="#fff" strokeWidth="12" />
      <path d="M95 0 L150 220 M460 0 L500 220" stroke="#fff" strokeWidth="12" />
      <rect x="180" y="62" width="80" height="44" rx="8" fill="#d3e3db" />
      <rect x="20" y="150" width="70" height="44" rx="8" fill="#d3e3db" />
      <rect x="505" y="150" width="70" height="44" rx="8" fill="#d3e3db" />
      <path d="M318 132 c-20-26-32-40-32-58 a32 32 0 0 1 64 0 c0 18-12 32-32 58 z" fill="#234b3f" />
      <circle cx="318" cy="74" r="11" fill="#fff" />
      {label && <text x="362" y="82" fontFamily="Inter, system-ui, sans-serif" fontSize="17" fontWeight="700" fill="#234b3f">{label}</text>}
      {c.street && <text x="170" y="206" fontFamily="Inter, system-ui, sans-serif" fontSize="14" fontWeight="600" fill="#55685f">{c.street}</text>}
    </svg>
  )
}

export default function ClinicCard({ clinic: c }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (!copied) return undefined; const t = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(t) }, [copied])

  if (!c) {
    return (
      <section className="pf-card ph-clinic" aria-label="Your clinic">
        <h2>Your clinic</h2>
        <div className="ph-blank"><span className="pf-ico"><MapPin size={20} aria-hidden="true" /></span><strong>No clinic yet</strong><p>Your clinic appears here after you book a session.</p></div>
      </section>
    )
  }
  const copy = async () => {
    const text = c.full
    try { await navigator.clipboard.writeText(text) } catch {
      // Older browsers / no permission: a hidden textarea still copies the same text.
      const t = Object.assign(document.createElement('textarea'), { value: text })
      t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0'
      document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove()
    }
    setCopied(true)
  }
  return (
    <section className="pf-card ph-clinic" aria-label="Your clinic">
      <h2>Your clinic</h2>
      <ClinicMap c={c} />
      <div className="ph-clinic-head">
        <span className="pf-ico"><MapPin size={20} aria-hidden="true" /></span>
        <div>
          <h3>{c.name}</h3>
          {c.line1 && <p>{c.line1}</p>}
          {c.line2 && <p>{c.line2}</p>}
        </div>
      </div>
      {(c.hours || c.phone) && (
        <div className="ph-clinic-meta">
          {c.hours && <span className={/^open/i.test(c.hours) ? 'ph-open' : 'ph-closed'}><Clock size={14} aria-hidden="true" /> {c.hours}</span>}
          {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}><Phone size={14} aria-hidden="true" /> {c.phone}</a>}
        </div>
      )}
      <div className="ph-clinic-actions">
        {c.mapsUrl && <a className="pf-btn primary" href={c.mapsUrl} target="_blank" rel="noopener"><Navigation size={16} aria-hidden="true" /> Get directions</a>}
        <button type="button" className="pf-btn" onClick={copy}><Copy size={16} aria-hidden="true" /> Copy address</button>
      </div>
      {copied && <div className="ph-copied" role="status">Copied</div>}
    </section>
  )
}
