import { PROVIDER_PATHS } from '../assets/providers/paths'
import { makerOf } from '../lib/makerOf'

/** The maker's logo for a model id or name, or `fallback` (default: nothing) when the maker is unknown. Decorative: the model name sits next to it. */
export function ProviderLogo({ model, size = 16, fallback = null }: { model: string | undefined; size?: number; fallback?: React.ReactNode }) {
  const maker = makerOf(model)
  if (!maker) return <>{fallback}</>
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" focusable="false" style={{ flex: 'none', color: maker === 'claude' ? '#d97757' : undefined }} data-testid={`provider-logo-${maker}`}>
      {PROVIDER_PATHS[maker]!.map((d, i) => <path key={i} d={d} />)}
    </svg>
  )
}
