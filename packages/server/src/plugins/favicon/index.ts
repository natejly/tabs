import type { PluginManifest } from '../types.js'
import { mountFavicon, realNet } from './favicon.js'

/** Site icons for chat links. `BOATHOUSE_FAVICON_DDG=1` tries DuckDuckGo when a site has none. Off unless that is set. No settings switch. */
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
  routes: (app, ctx) => mountFavicon(app, ctx.cfg.dataRoot, realNet(), process.env.BOATHOUSE_FAVICON_DDG === '1'),
}
export default favicon
