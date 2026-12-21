import { derefSecret } from '../secrets/providers.js'
import { open } from '../../secrets.js'
import type { Ctx } from '../../ctx.js'
import { providerOf } from '../../providers/models.js'
import type { ToolParam } from '../../claude.js'
import type { SearchProvider } from '../../slots.js'
import { serverToolName, type PluginManifest } from '../types.js'
import { BRAVE_HOST, braveSearch, webFetchTool, webSearchTool } from './tools.js'

const SERVER_TOOLS: Record<string, ToolParam[]> = {
  anthropic: [{ type: 'web_search_20260209', name: 'web_search' }, { type: 'web_fetch_20260209', name: 'web_fetch' }],
  openai: [{ type: 'web_search', name: 'web_search' } as never],
}
/** Set while the server runs, so the search key can come from Settings (sealed) as well as BRAVE_API_KEY. */
let live: Ctx | undefined
const braveKey = (): string | undefined => {
  let v: unknown
  try { v = live?.settings.pluginSetting('web', 'braveKey') } catch { /* the ctx that booted this plugin is closed (a later ctx in one process, as in tests): use the env */ }
  if (typeof v === 'string' && v) { try { return open(live!.cfg.dataRoot, v) } catch { /* unreadable: fall back to the env */ } }
  return process.env.BRAVE_API_KEY || undefined
}
const brave = async (query: string, o: { signal?: AbortSignal }): Promise<string> => {
  if (!query.trim()) throw new Error('Search query is empty')
  if (o.signal?.aborted) throw new Error('Search was cancelled')
  const k = braveKey() ?? ''
  return braveSearch(query, live && k ? await derefSecret(live, k) : k, fetch, o.signal) // a secret-provider reference is read now
}
// `search` is a getter so the key is read per call: no key, no local search.
const braveOnly: SearchProvider = { host: BRAVE_HOST, get search() { return braveKey() ? brave : undefined } }
const ownSearch: SearchProvider = { host: BRAVE_HOST, serverTools: (p) => SERVER_TOOLS[p] ?? [], get search() { return braveOnly.search } }

/**
 * Which tools a turn gets comes from the chosen search provider: its server tools for this model, else its local search.
 * The default (`model`) is Anthropic's and OpenAI's built-ins, and Brave for the other models when a Brave key is set in Settings or BRAVE_API_KEY.
 */
const web: PluginManifest = {
  id: 'web',
  name: 'Web',
  icon: 'globe',
  version: '1.0.0',
  description: 'Search the web and read pages',
  tools: [],
  serverTools: SERVER_TOOLS.anthropic,
  settings: { fields: [{ key: 'braveKey', kind: 'secret', label: 'Brave Search API key', desc: 'Lets Bots on other models search the web. Stored sealed on this computer.', default: '' }] },
  booted: (ctx) => { live = ctx },
  collections: ['web_sites'],
  consumes: ['search'],
  provides: [
    { slot: 'search', id: 'model', label: "Model's own search, Brave fallback", description: 'Anthropic and OpenAI search with their built-in tools; other models use Brave Search when BRAVE_API_KEY is set', impl: ownSearch },
    {
      slot: 'search', id: 'brave', label: 'Brave Search', description: 'Local web search on every model (needs a Brave Search API key in Settings or BRAVE_API_KEY)', impl: braveOnly,
      status: () => (braveKey() ? { state: 'ready' } : { state: 'needs_connection', hint: 'Add a Brave Search API key in Settings, or BRAVE_API_KEY to the server\'s .env.' }),
    },
  ],
  forProvider: (p, ctx, agent, readOnly) => {
    let sp: SearchProvider
    try { sp = ctx.slots.get('search', { agent }) } catch { return { tools: [webFetchTool], serverTools: [] } }
    const st = readOnly ? [] : sp.serverTools?.(p) ?? [] // read-only turns drop server tools, so keep the local read-only ones
    if (st.some((t) => serverToolName(t) === 'web_search')) return { serverTools: st, tools: st.some((t) => serverToolName(t) === 'web_fetch') ? [] : [webFetchTool] }
    return { tools: sp.search ? [webFetchTool, webSearchTool] : [webFetchTool], serverTools: [] }
  },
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
  partOfCore: true,
}
export default web
