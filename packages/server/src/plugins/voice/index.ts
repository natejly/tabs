import type { PluginManifest } from '../types.js'

/** Stub (V3 section V). Not Bot-facing (no tools): it is the dictation/call feature, so it is never suggested. `status()` should check OPENAI_API_KEY. */
const voice: PluginManifest = {
  id: 'voice',
  name: 'Voice',
  icon: 'mic',
  version: '0.0.0',
  description: 'Dictation and voice calls',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  status: () => ({ state: 'needs_connection' }),
}
export default voice
