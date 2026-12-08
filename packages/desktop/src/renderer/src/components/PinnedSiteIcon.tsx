import type { PinnedSite } from '../lib/pinnedSites'
import { siteHue, siteLetter } from '../lib/pinnedSites'
import { useFavicon } from '../lib/favicon'

/** A pinned site's face inside its rail tile: the best icon on a light plate with padding (small and transparent icons read in both themes), else the site's first letter on a colour from its domain. */
export function PinnedSiteIcon({ pin }: { pin: PinnedSite }) {
  const small = useFavicon(pin.icon ? undefined : pin.url) // no large icon yet: the plain favicon main already has
  const src = pin.icon ?? small
  return src
    ? <span className="rail-site-ico"><img src={src} alt="" draggable={false} /></span>
    : <span className="rail-site-ico letter" style={{ background: `hsl(${siteHue(pin.url)} 45% 38%)` }} aria-hidden="true">{siteLetter(pin)}</span>
}
