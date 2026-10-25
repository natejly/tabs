import type { ContextKind, ContextResponse, ContextSource, ManifestItem } from '@boathouse/protocol'
import { formatTokens } from './format'
import type { PanelItem } from './panel'

export interface MapTile {
  id: string
  kind: ContextKind | 'free'
  label: string
  tokens: number
  cachedTokens: number
  blockId?: string
  /** Source ids this tile selects in the list. */
  rows: string[]
  /** Percent of the map box. */
  x: number
  y: number
  w: number
  h: number
}

const KIND_LABEL: Record<ContextKind, string> = {
  system: 'System', tools: 'Tools', memory: 'Memories', files: 'Files', chat: 'Chat', results: 'Results', summary: 'Summary',
}

interface Box { x: number; y: number; w: number; h: number }
interface Item { v: number; i: number }

/** Squarified treemap in a 100×100 box. Areas match the weights. */
export function pack(weights: number[]): Box[] {
  const out: Box[] = weights.map(() => ({ x: 0, y: 0, w: 0, h: 0 }))
  const items = weights.map((v, i) => ({ v: Math.max(0, v), i })).filter((it) => it.v > 0)
  const sum = items.reduce((n, it) => n + it.v, 0)
  if (!sum) return out
  for (const it of items) it.v = (it.v / sum) * 10_000
  items.sort((a, b) => b.v - a.v)
  const place = (row: Item[], x: number, y: number, w: number, h: number): number => {
    const s = row.reduce((n, it) => n + it.v, 0)
    if (w >= h) {
      const rh = w ? s / w : 0
      let cx = x
      for (const it of row) { const rw = rh ? it.v / rh : 0; out[it.i] = { x: cx, y, w: rw, h: rh }; cx += rw }
      return rh
    }
    const rw = h ? s / h : 0
    let cy = y
    for (const it of row) { const rh = rw ? it.v / rw : 0; out[it.i] = { x, y: cy, w: rw, h: rh }; cy += rh }
    return rw
  }
  const worst = (row: Item[], side: number) => {
    const s = row.reduce((n, it) => n + it.v, 0)
    const max = Math.max(...row.map((it) => it.v)), min = Math.min(...row.map((it) => it.v))
    const side2 = side * side
    return Math.max((side2 * max) / (s * s), (s * s) / (side2 * min))
  }
  const walk = (rest: Item[], x: number, y: number, w: number, h: number) => {
    if (!rest.length || w <= 0 || h <= 0) return
    if (rest.length === 1) { place(rest, x, y, w, h); return }
    const side = Math.min(w, h)
    const row = [rest[0]!]
    let i = 1
    while (i < rest.length && worst(row, side) >= worst([...row, rest[i]!], side)) row.push(rest[i++]!)
    const thick = place(row, x, y, w, h)
    if (w >= h) walk(rest.slice(row.length), x, y + thick, w, h - thick)
    else walk(rest.slice(row.length), x + thick, y, w - thick, h)
  }
  walk(items, 0, 0, 100, 100)
  return out
}

/** "1% of 1M". Under 10% keeps one decimal so a small window does not round to 0. */
export function windowUsed(used: number, window: number): string {
  const p = window > 0 ? (Math.max(0, used) / window) * 100 : 0
  const pct = p < 10 ? String(Math.round(p * 10) / 10).replace(/\.0$/, '') : String(Math.round(p))
  return `${pct}% of ${formatTokens(window)}`
}

/** One tile per kind, one per summary block. Areas are the used portion, not the empty window. */
export function contextTiles(r: Pick<ContextResponse, 'sources' | 'free'>): MapTile[] {
  const grouped = new Map<string, MapTile>()
  for (const s of r.sources ?? []) {
    if (s.tokens <= 0) continue
    const id = s.kind === 'summary' ? `summary:${s.blockId ?? s.id}` : s.kind
    const g = grouped.get(id)
    if (!g) grouped.set(id, { id, kind: s.kind, label: s.kind === 'summary' ? s.label : KIND_LABEL[s.kind], tokens: s.tokens, cachedTokens: s.cachedTokens, blockId: s.blockId, rows: [s.id], x: 0, y: 0, w: 0, h: 0 })
    else { g.tokens += s.tokens; g.cachedTokens += s.cachedTokens; g.rows.push(s.id) }
  }
  const tiles = [...grouped.values()]
  const boxes = pack(tiles.map((t) => t.tokens))
  return tiles.map((t, i) => ({ ...t, ...boxes[i]! }))
}

export const rowId = (id: string) => `cp-src-${id}`
/** The list row a tile click scrolls to, and the summary block it opens. */
export function pickTile(t: MapTile): { row?: string; blockId?: string } {
  return { ...(t.rows[0] ? { row: rowId(t.rows[0]) } : {}), ...(t.blockId ? { blockId: t.blockId } : {}) }
}

export interface LegendRow extends ContextSource { ids: string[] }
/** Legend rows: memory and tools sources collapse into one row each; the row takes the first source's id. */
export function legendRows(sources: ContextSource[]): LegendRow[] {
  const out: LegendRow[] = []
  const merged = new Map<string, LegendRow>()
  for (const s of sources) {
    if (s.tokens <= 0) continue
    if (s.kind !== 'memory' && s.kind !== 'tools') { out.push({ ...s, ids: [s.id] }); continue }
    const m = merged.get(s.kind)
    if (m) { m.tokens += s.tokens; m.cachedTokens += s.cachedTokens; m.ids.push(s.id) }
    else { const r = { ...s, label: KIND_LABEL[s.kind], ids: [s.id] }; merged.set(s.kind, r); out.push(r) }
  }
  return out
}

export type Target =
  | { t: 'beside'; item: PanelItem }
  | { t: 'tab'; tab: 'Details' | 'Library' }
  | { t: 'go'; to: string }

/** Where clicking a manifest item goes; null = nothing to open (a search, a stored output). */
export function targetOf(i: ManifestItem): Target | null {
  switch (i.kind) {
    case 'canvas': case 'doc': return { t: 'beside', item: { type: i.kind, id: i.id, title: i.label } }
    case 'file': return { t: 'beside', item: { type: 'file', id: i.id, title: i.label } }
    case 'memory': return { t: 'tab', tab: 'Details' }
    case 'skill': return { t: 'go', to: 'apps' }
    case 'tool': return { t: 'go', to: 'settings:apps' }
    case 'index': return { t: 'go', to: 'settings:context' }
    default: return null
  }
}

/** Manifest grouped for display: what was put in the prompt, then what the Bot opened. */
export function groupManifest(items: ManifestItem[]): { how: ManifestItem['how']; title: string; items: ManifestItem[] }[] {
  return ([['injected', 'Put in the prompt'], ['opened', 'Opened by the Bot']] as const)
    .map(([how, title]) => ({ how, title, items: items.filter((i) => i.how === how) }))
    .filter((g) => g.items.length)
}

export type ScopeKey = 'ownWakeLines' | 'sharedWakeLines' | 'filesInlineTokens'
/** A switch is on while the effective setting would put something in the prompt. */
export const isOn = (effective: Partial<Record<ScopeKey, number>>, k: ScopeKey): boolean => (effective[k] ?? 1) > 0
/** Patch for a switch: off = 0 for this chat; on = drop the override so the Bot's setting applies again. */
export const switchPatch = (k: ScopeKey, on: boolean): Record<string, 0 | null> => ({ [k]: on ? null : 0 })
