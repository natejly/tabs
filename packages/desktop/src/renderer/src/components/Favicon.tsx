import type { ReactNode } from 'react'
import { useFavicon } from '../lib/favicon'
import { Icon } from './icons'

/** A page's icon at `size`px, else `fallback` (the globe by default). The image is a data: URL main fetched (the CSP blocks remote images). */
export function Favicon({ url, size = 14, probe, fallback }: { url?: string; size?: number; probe?: boolean; fallback?: ReactNode }) {
  const src = useFavicon(url, probe)
  return src
    ? <img className="favicon" src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
    : <>{fallback ?? <Icon name="globe" size={size} />}</>
}
