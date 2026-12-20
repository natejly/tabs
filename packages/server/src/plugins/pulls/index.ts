import type { PluginManifest } from '../types.js'
import { pullRoutes } from './routes.js'

/** Pull requests page (GitHub through gh): lists, detail and owner-press actions. Unverified against a real account; off by default. */
const pulls: PluginManifest = {
  id: 'pulls', name: 'Pull requests', icon: 'branch', version: '1.0.0',
  description: 'See your pull requests across repos, read one (checks, reviewers, timeline) and merge, close or mark it ready. Needs gh signed in; unverified',
  tools: [], outbound: [], defaultEnabled: false, routes: pullRoutes,
}
export default pulls
