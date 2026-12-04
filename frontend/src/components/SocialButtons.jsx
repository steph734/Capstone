// Social sign in, minimal: a light divider and the Google "G" and Facebook "f" logos, nothing else (mockups 365-367).
// Used on Login, Sign up and the finish-setup screen. Each logo is a plain button that opens the provider's popup from
// its own click handler; the server verifies the token (api/_lib/socialAuth.js).
import { useEffect } from 'react'
import ProviderLogo from './ProviderLogo'
import { PROVIDER_LABEL, preloadProviders, providerConfigured, useSocialSignIn } from '../utils/socialAuth'
import './SocialButtons.css'

const PROVIDERS = ['google', 'facebook']

export default function SocialButtons({ label = 'or continue with', onSignedIn, disabled = false }) {
  const { busy, error, start } = useSocialSignIn(onSignedIn)
  useEffect(() => { preloadProviders() }, [])

  return (
    <div className="sb">
      <div className="sb-divider"><span>{label}</span></div>
      <div className="sb-row">
        {PROVIDERS.map((p) => {
          const ready = providerConfigured(p)
          const name = PROVIDER_LABEL[p]
          const blocked = !ready || disabled || Boolean(busy)
          return (
            <button
              key={p}
              type="button"
              className={`sb-logo${ready ? '' : ' sb-logo--off'}${busy === p ? ' sb-logo--busy' : ''}`}
              aria-label={`Continue with ${name}`}
              title={ready ? `Continue with ${name}` : `${name} sign-in is not configured`}
              aria-disabled={blocked ? 'true' : undefined}
              aria-busy={busy === p ? 'true' : undefined}
              onClick={() => { if (!blocked) start(p) }}
            >
              <ProviderLogo provider={p} size={34} />
            </button>
          )
        })}
      </div>
      {busy && <p className="sb-note" role="status">Signing you in with {PROVIDER_LABEL[busy]}…</p>}
      {error && <p className="sb-error" role="alert">{error}</p>}
    </div>
  )
}
