import type { SearchEngineId } from '@boathouse/protocol'
// Remote search suggestions for the address bar: each engine's own suggest endpoint (the same ones its browser uses), and a reader for the answers. Electron-free: tests load it directly.

const ENDPOINT: Partial<Record<SearchEngineId, string>> = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=',
  bing: 'https://api.bing.com/osjson.aspx?query=',
  brave: 'https://search.brave.com/api/suggest?q=',
  ecosia: 'https://ac.ecosia.org/autocomplete?type=list&q=',
  kagi: 'https://kagi.com/api/autosuggest?q=', // answers only with a Kagi session: none here, so it lists nothing
}
/** Where to ask `engine` about `query`; null for an engine with no suggest endpoint (Custom). */
export const suggestUrl = (engine: SearchEngineId, query: string): string | null => (ENDPOINT[engine] ? ENDPOINT[engine] + encodeURIComponent(query) : null)

/** The phrases in an engine's answer: `[query, [phrase...]]` (Google, Bing, DuckDuckGo, Brave, Ecosia), `{suggestions: [...]}`, or `[{t: phrase}]` (Kagi). Never throws. */
export function parseSuggestions(body: unknown, limit = 5): string[] {
  const list = Array.isArray(body) && Array.isArray(body[1]) ? body[1] : Array.isArray(body) ? body : (body as { suggestions?: unknown })?.suggestions
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const x of list) {
    const s = typeof x === 'string' ? x : x && typeof x === 'object' ? ((x as { t?: unknown; phrase?: unknown }).t ?? (x as { phrase?: unknown }).phrase) : undefined
    if (typeof s === 'string' && s.trim() && !out.includes(s.trim())) out.push(s.trim().slice(0, 200))
    if (out.length >= limit) break
  }
  return out
}
