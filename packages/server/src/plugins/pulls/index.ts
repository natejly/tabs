import type { PluginManifest } from '../types.js'
import { pullRoutes } from './routes.js'

/** Pull requests page (GitHub through gh; GitLab, Azure DevOps and Forgejo listed read-only through glab, az and tea): lists, detail and owner-press actions. Unverified against a real account; off by default. */
const pulls: PluginManifest = {
  id: 'pulls', name: 'Pull requests', icon: 'branch', version: '1.0.0',
  description: 'Your pull requests across repos: saved views, details, and merge, close or ready as you. Needs gh',
  tools: [], hot: [], outbound: [], defaultEnabled: false, routes: pullRoutes,
  capabilities: ['host_shell'], // ctx.bridge only, to list Your computers; no host_* tool surface, so the gate is unchanged
}
export default pulls
