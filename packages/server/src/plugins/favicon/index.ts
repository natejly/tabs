import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { domainTrusted, normDomain } from '../../trusted.js'
import { mountFavicon, realNet } from './favicon.js'

/** Trusted sites and connected apps (their homepages). Anything else needs a visit by the owner (see visited.ts). */
export function knownSite(ctx: Pick<Ctx, 'settings' | 'plugins'>, domain: string): boolean {
  const apps = ctx.plugins.list().flatMap((m) => { try { const h = m.homepage ? normDomain(new URL(m.homepage).hostname) : undefined; return h ? [h] : [] } catch { return [] } })
  return domainTrusted(domain, ctx.settings.get().trustedDomains) || domainTrusted(domain, apps)
}

/** Site icons for chat links, fetched only for sites the owner knows (trusted, a connected app, or visited). `BOATHOUSE_FAVICON_DDG=1` tries DuckDuckGo when a site has none. Off unless that is set. No settings switch. */
const favicon: PluginManifest = {
  id: 'favicon',
  name: 'Link icons',
  icon: 'globe',
  version: '1.0.0',
  description: 'Site icons for links in chat',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  routes: (app, ctx) => mountFavicon(app, ctx.cfg.dataRoot, realNet(), process.env.BOATHOUSE_FAVICON_DDG === '1', (domain) => knownSite(ctx, domain)),
}
export default favicon
