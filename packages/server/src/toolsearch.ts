import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { S, str, type ToolDef } from './tools/types.js'

/** Local tool search for providers without a native one: hot tools + `tool_search`; matches join the tool list for the rest of the session. */
export const LOCAL_SEARCH_NAME = 'tool_search'
export const SEARCH_RESULTS = 5

const key = (session: string) => `toolsloaded:${session}`
/** Tools this session has loaded, in load order. */
export function loadedTools(ctx: Ctx, session: string): string[] {
  try { const v: unknown = JSON.parse(kvGet(ctx.db, key(session)) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}
export function markLoaded(ctx: Ctx, session: string, names: string[]): void {
  const have = loadedTools(ctx, session)
  const add = [...new Set(names)].filter((n) => !have.includes(n))
  if (add.length) kvSet(ctx.db, key(session), JSON.stringify([...have, ...add]))
}

export interface Doc { name: string; description: string }
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** BM25 over name (counted twice) + description; best first, zero-score docs dropped. */
export function rank(docs: Doc[], query: string, limit = SEARCH_RESULTS): Doc[] {
  const q = [...new Set(words(query))]
  const toks = docs.map((d) => [...words(d.name), ...words(d.name), ...words(d.description)])
  const avg = toks.reduce((n, t) => n + t.length, 0) / (docs.length || 1)
  const df = (w: string) => toks.filter((t) => t.includes(w)).length
  const score = (t: string[]) =>
    q.reduce((sum, w) => {
      const f = t.filter((x) => x === w || (w.length > 3 && x.startsWith(w))).length // prefix match for words over 3 letters ("event" finds "events")
      if (!f) return sum
      const n = df(w)
      return sum + Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * t.length) / avg)))
    }, 0)
  return docs.map((d, i) => ({ d, s: score(toks[i]!) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.d)
}

/** Stable text: a changing count would bust the cached tool prefix. */
const SEARCH_DESCRIPTION = 'Find a few tools by keyword (for example "calendar" or "shell on the owner\'s Mac"). Matches are loaded and callable on your next step. load_namespace loads every tool in one plugin at once.'

/** The `tool_search` function tool over the not-yet-loaded `lazy` tools. */
export function searchDef(lazy: Doc[]): ToolDef {
  return {
    name: LOCAL_SEARCH_NAME,
    description: SEARCH_DESCRIPTION,
    properties: { query: S('What you want to do, in a few words') },
    required: ['query'],
    summary: (i) => `Search tools: ${String(i.query ?? '')}`,
    async run(i, c) {
      const hits = rank(lazy, str(i.query, 'query'))
      if (!hits.length) return 'No tools matched. Try other words, or load_namespace for a whole plugin.'
      markLoaded(c.ctx, c.t.mSessionId, hits.map((h) => h.name))
      return `Loaded ${hits.length} tool${hits.length === 1 ? '' : 's'}; call them now:\n${hits.map((h) => `- ${h.name}: ${h.description}`).join('\n')}`
    },
  }
}

export const LOAD_NAMESPACE = 'load_namespace'
export interface NsGroup { id: string; name: string; tools: Doc[] }

/** Load every not-yet-loaded tool in one plugin. Description is byte-stable (the live list sits after the cache breakpoint). */
export function namespaceDef(groups: NsGroup[]): ToolDef {
  return {
    name: LOAD_NAMESPACE,
    description: 'Load every tool in one plugin namespace so you can call them on your next step. namespace is the plugin id. Namespaces that are not loaded yet are listed after the cached prompt, and a loaded namespace stays for this conversation.',
    properties: { namespace: S('Plugin id, such as "mac" or "google"') },
    required: ['namespace'],
    summary: (i) => `Load tools: ${String(i.namespace ?? '')}`,
    async run(i, c) {
      const id = str(i.namespace, 'namespace')
      const g = groups.find((x) => x.id === id)
      if (!g || !g.tools.length) return `No unloaded tools in "${id}". Use a namespace listed after the cached prompt, or tool_search.`
      markLoaded(c.ctx, c.t.mSessionId, g.tools.map((t) => t.name))
      return `Loaded ${g.tools.length} ${g.name} tool${g.tools.length === 1 ? '' : 's'}; call them now:\n${g.tools.map((t) => `- ${t.name}: ${t.description}`).join('\n')}`
    },
  }
}
