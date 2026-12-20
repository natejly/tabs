import type { PluginManifest } from '../types.js'
import { pullRoutes } from './routes.js'

/** Pull requests page (GitHub through gh): lists, detail and owner-press actions. Unverified against a real account; off by default. */
const pulls: PluginManifest = {
  id: 'pulls', name: 'Pull requests', icon: 'branch', version: '1.0.0',
  description: 'Your pull requests across repos with saved views, a detail (description, labels, reviewers, checks, comments, timeline) and merge, close, ready, update-branch and more as your own presses; reads can go through a paired computer. Needs gh signed in; unverified',
  tools: [], hot: [], outbound: [], defaultEnabled: false, routes: pullRoutes,
}
export default pulls
