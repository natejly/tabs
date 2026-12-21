import type { ReactNode } from 'react'
import { siteName } from '../../../shared/siteName'
import { useFavicon } from '../lib/favicon'
import { Icon } from './icons'

const hue = (s: string): number => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h }
/** No icon yet or none exists: the site's first letter on a tint from its host, never a generic globe. */
function LetterTile({ url, size }: { url: string; size: number }) {
  let host = ''
  try { host = new URL(url).hostname } catch { return <Icon name="globe" size={size} /> }
  if (/^[\d.:]+$/.test(host) || host === 'localhost') return <Icon name="globe" size={size} /> // an address with no name has no letter
  const letter = siteName(host).charAt(0).toUpperCase() || '?'
  const h = hue(host.replace(/^www\./, ''))
  return <span className="favicon-tile" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.62), background: `hsl(${h} 45% 38%)`, color: 'var(--white)' }}>{letter}</span>
}

/** A page's icon at `size`px, else `fallback`, else the site's letter tile (a globe only when there is no address). The image is a data: URL main fetched or Chrome had (the CSP blocks remote images). */
export function Favicon({ url, size = 14, probe, fallback }: { url?: string; size?: number; probe?: boolean; fallback?: ReactNode }) {
  const src = useFavicon(url, probe)
  return src
    ? <img className="favicon" src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
    : <>{fallback ?? (url ? <LetterTile url={url} size={size} /> : <Icon name="globe" size={size} />)}</>
}
