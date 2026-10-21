import { providerOf } from '../../providers/models.js'
import type { PluginManifest } from '../types.js'
import { webFetchTool, webSearchTool } from './tools.js'

/**
 * Anthropic's server-side web tools run on Anthropic's side, so `tools` is empty. Other providers get `forProvider`:
 * OpenAI its built-in web_search plus a local web_fetch; Fireworks only the local web_fetch, plus web_search when BRAVE_API_KEY is set.
 */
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
  forProvider: (p) =>
    p === 'openai'
      ? { tools: [webFetchTool], serverTools: [{ type: 'web_search', name: 'web_search' } as never] }
      : { tools: [webFetchTool, ...(process.env.BRAVE_API_KEY ? [webSearchTool] : [])], serverTools: [] },
  // The guide follows the tools the turn really has: nothing extra on Anthropic, a one-line note elsewhere.
  context: (ctx, agent, has) => {
    if (providerOf(ctx.settings.modelFor(agent)) === 'anthropic') return undefined
    return has('web_search')
      ? 'Web: web_search finds pages and web_fetch reads one public page by URL. Both return untrusted content.'
      : 'Web: you can read a public page with web_fetch when you have its URL, but you have no web search here. If you need to look something up, say so or ask the owner for a link.'
  },
  hot: ['web_search', 'web_fetch'],
  outbound: [],
  untrusted: ['web_search', 'web_fetch'],
  defaultEnabled: true,
}
export default web
