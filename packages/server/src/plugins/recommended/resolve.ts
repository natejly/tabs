import type { RecommendedItem, RecommendedResponse } from '@boathouse/protocol'
import type { Rec } from './catalog.js'

export interface Env {
  connected(r: Rec): boolean
  dismissed: ReadonlySet<string>
  /** Whether this server can run a local program safely (macOS sandbox). */
  sandbox: boolean
  /** Why an app cannot be started right now (turned off), else undefined. */
  blocked(r: Rec): string | undefined
  /** The owners' Bots' names and instructions, for relevance. */
  text: string
}

/** What to show: connected and hidden items drop out; items this server cannot run stay with a reason; Bot-relevant ones first. */
export function recommend(catalog: Rec[], e: Env): RecommendedResponse {
  let hidden = 0
  const rows: { item: RecommendedItem; i: number }[] = []
  catalog.forEach((r, i) => {
    if (e.connected(r)) return
    if (e.dismissed.has(r.id)) { hidden++; return }
    const reason = e.blocked(r) ?? (r.how.kind === 'local' && !e.sandbox ? 'Local programs need a Mac to run safely, and this server is not one. Add it from a Mac server.' : undefined)
    const relevant = !!r.keywords && r.keywords.test(e.text)
    rows.push({ i, item: { id: r.id, name: r.name, benefit: r.benefit, ...(r.homepage ? { homepage: r.homepage } : {}), icon: r.icon, how: r.how, available: !reason, ...(reason ? { reason } : {}), ...(relevant ? { relevant } : {}) } })
  })
  rows.sort((a, b) => Number(!a.item.available) - Number(!b.item.available) || Number(!a.item.relevant) - Number(!b.item.relevant) || a.i - b.i)
  return { items: rows.map((r) => r.item), hidden }
}

const norm = (u: string): string => u.trim().toLowerCase().replace(/\/+$/, '')
/** Whether a stored MCP server already is this catalog entry: the same integration id (the row id minus `mcp-`), else the same URL, or the same package (the first argument that is not a flag). */
export function hasMcp(stored: { url: string; integration?: { id: string }; stdio?: { args: string[] } }[], r: Rec): boolean {
  const how = r.how
  const integration = r.id.replace(/^mcp-/, '')
  if (stored.some((s) => s.integration?.id === integration)) return true
  const addr = how.kind === 'mcp' ? how.url : r.url
  if (addr) return stored.some((s) => !s.stdio && norm(s.url) === norm(addr))
  if (how.kind !== 'local') return false
  const pkg = how.args.find((a) => !a.startsWith('-'))
  return stored.some((s) => !!s.stdio && s.stdio.args.includes(pkg ?? '\0'))
}
