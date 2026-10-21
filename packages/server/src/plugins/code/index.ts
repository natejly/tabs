import type { PluginManifest } from '../types.js'

/** Stub (V3 section C). Phase 2: add the `execute` tool to `tools`, set `requires: 'box'`; nothing else changes. */
const code: PluginManifest = {
  id: 'code',
  name: 'Code mode',
  icon: 'code',
  version: '0.0.0',
  description: 'Run TypeScript that calls your tools in one step',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  requires: 'box',
}
export default code
