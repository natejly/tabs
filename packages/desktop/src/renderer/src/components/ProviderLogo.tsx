import { PROVIDER_PATHS } from '../assets/providers/paths'
import { sessionMaker } from '../lib/makerOf'

/** The maker's logo for a model id or name (a coding session's `engine` stands in when it has no model id), or `fallback` (default: nothing) when the maker is unknown. Decorative: the model name sits next to it. The one place both composers pick their logo. */
export function ProviderLogo({ model, engine, size = 16, fallback = null }: { model: string | undefined; engine?: string; size?: number; fallback?: React.ReactNode }) {
  const maker = sessionMaker(model, engine)
  if (!maker) return <>{fallback}</>
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" focusable="false" style={{ flex: 'none', color: maker === 'claude' ? 'var(--brand-claude)' : undefined }} data-testid={`provider-logo-${maker}`}>
      {PROVIDER_PATHS[maker]!.map((d, i) => <path key={i} d={d} />)}
    </svg>
  )
}
