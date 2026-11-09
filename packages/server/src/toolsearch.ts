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

export const LOAD_TOOLS_NAME = 'load_tools'

/** A plugin's cold tools, named in `load_tools`. */
export interface Namespace { id: string; name: string; tools: string[] }

/** Most tools a description-only match may preload, and the most descriptions one word may appear in before it counts as too common to mean anything. */
export const INTENT_DESC_MAX = 6
const STOP = new Set(['this', 'that', 'with', 'from', 'your', 'have', 'what', 'when', 'will', 'then', 'them', 'they', 'there', 'about', 'into', 'some', 'just', 'please', 'could', 'would', 'should', 'want', 'need', 'make', 'does', 'using', 'used', 'tool', 'owner'])
/** Loose stem: drop a trailing ing/ed/s so "invoices" meets "invoice". */
const stem = (w: string): string => { const r = w.replace(/(ing|ed|s)$/, ''); return r.length >= 3 ? r : w }

/** Tool names of plugins the text names (id, name, or tool name) as a whole word of 3+ letters, plus up to INTENT_DESC_MAX tools whose description shares a 4+ letter word with the text. */
export function intentNames(docs: { name: string; plugin: string; pluginName: string; description?: string }[], text: string): string[] {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3))
  const hit = new Set<string>()
  for (const d of docs) {
    const keys = [d.plugin, d.pluginName, d.name]
    if (keys.some((k) => k.toLowerCase().split(/[^a-z0-9]+/).some((p) => p.length >= 3 && words.has(p)))) hit.add(d.plugin)
  }
  const named = docs.filter((d) => hit.has(d.plugin)).map((d) => d.name)
  const q = new Set([...words].filter((w) => w.length >= 4 && !STOP.has(w)).map(stem))
  const dw = docs.map((d) => new Set((d.description ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4).map(stem)))
  const common = new Set([...q].filter((w) => dw.filter((s) => s.has(w)).length > INTENT_DESC_MAX))
  const scored = docs.map((d, i) => ({ name: d.name, n: [...q].filter((w) => !common.has(w) && dw[i]!.has(w)).length })).filter((x) => x.n >= 2 && !named.includes(x.name))
  return [...named, ...scored.sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1)).slice(0, INTENT_DESC_MAX).map((x) => x.name)]
}

/** One small tool whose description lists every cold namespace, so it does not change as namespaces load. */
export function loadToolsDef(namespaces: Namespace[]): ToolDef {
  const list = [...namespaces].sort((a, b) => (a.id < b.id ? -1 : 1))
  return {
    name: LOAD_TOOLS_NAME,
    readOnly: true,
    description: `Load one tool namespace for the rest of this chat. Namespaces: ${list.map((n) => `${n.id} (${n.name})`).join(', ')}.`,
    properties: { namespace: S('Namespace id from the list above') },
    required: ['namespace'],
    summary: (i) => `Load tools: ${String(i.namespace ?? '')}`,
    async run(i, c) {
      const id = str(i.namespace, 'namespace')
      const ns = list.find((n) => n.id === id)
      if (!ns) return `No namespace "${id}". Choose one of: ${list.map((n) => n.id).join(', ')}.`
      markLoaded(c.ctx, c.t.mSessionId, ns.tools)
      return `Loaded ${ns.tools.join(', ')}. Call them now.`
    },
  }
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

const NAMEISH = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/

/** The `tool_search` function tool over the not-yet-loaded `lazy` tools. `offered` = names of non-lazy tools this run already has; they are only reported, never loaded. */
export function searchDef(lazy: Doc[], offered: string[] = []): ToolDef {
  return {
    name: LOCAL_SEARCH_NAME,
    readOnly: true,
    description: 'Find more tools by keyword (e.g. "calendar", "run a shell command on the owner\'s Mac"). Matches are loaded and callable on your next step. load_tools loads one namespace.',
    properties: { query: S('What you want to do, in a few words') },
    required: ['query'],
    summary: (i) => `Search tools: ${String(i.query ?? '')}`,
    async run(i, c) {
      const q = str(i.query, 'query')
      const toks = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/^\+/, ''))
      const exact = toks.map((t) => lazy.find((d) => d.name === t)).filter((d): d is Doc => !!d)
      let hits = exact
      if (toks.length && toks.every((t) => NAMEISH.test(t))) {
        // Exact-name query: never fuzzy-search, or a miss loads unrelated tools that then stay in the prompt.
        const rest = [...new Set(toks)].filter((t) => !exact.some((d) => d.name === t))
        const lines = rest.map((t) => offered.includes(t) ? `${t} is already available; call it directly.` : `No tool named ${t} is available here. Do not search for it again. If you are a worker, finish with your result: your final message goes back to whoever started you.`)
        if (!exact.length) return lines.join('\n')
        markLoaded(c.ctx, c.t.mSessionId, exact.map((h) => h.name))
        return `Loaded ${exact.length} tool${exact.length === 1 ? '' : 's'}; call them now:\n${exact.map((h) => `- ${h.name}: ${h.description}`).join('\n')}${lines.length ? '\n' + lines.join('\n') : ''}`
      }
      hits = [...exact, ...rank(lazy, q).filter((h) => !exact.includes(h))]
      if (!hits.length) return 'No tools matched. Try other words.'
      markLoaded(c.ctx, c.t.mSessionId, hits.map((h) => h.name))
      return `Loaded ${hits.length} tool${hits.length === 1 ? '' : 's'}; call them now:\n${hits.map((h) => `- ${h.name}: ${h.description}`).join('\n')}`
    },
  }
}
