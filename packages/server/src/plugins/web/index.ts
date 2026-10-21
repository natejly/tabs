import type { PluginManifest } from '../types.js'

/** Anthropic's server-side web tools; they run on Anthropic's side, so `tools` is empty. */
const web: PluginManifest = {
  id: 'web',
  name: 'Web',
  icon: 'globe',
  version: '1.0.0',
  description: 'Search the web and read pages',
  tools: [],
  serverTools: [
    { type: 'web_search_20260209', name: 'web_search' },
    { type: 'web_fetch_20260209', name: 'web_fetch' },
  ],
  hot: ['web_search', 'web_fetch'],
  outbound: [],
  untrusted: ['web_search', 'web_fetch'],
  defaultEnabled: true,
}
export default web
