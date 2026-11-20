import { fileStore } from '../../secrets.js'
import type { PluginManifest } from '../types.js'

/** Provides the default `credential-store`; not Bot-facing. */
const secrets: PluginManifest = {
  id: 'secrets', name: 'Secret storage', icon: 'key', version: '1.0.0', description: 'Where Boathouse keeps its own secrets',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [],
  provides: [{ slot: 'credential-store', id: 'file', label: 'File on this computer', description: 'A 0600 file in the data folder', impl: (ctx) => fileStore(ctx.cfg.dataRoot) }],
}
export default secrets
