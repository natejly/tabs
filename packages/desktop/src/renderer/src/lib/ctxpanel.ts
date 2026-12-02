import type { ContextKind, ContextSource, ManifestItem } from '@boathouse/protocol'
import type { PanelItem } from './panel'

const KIND_LABEL: Record<ContextKind, string> = {
  system: 'System', tools: 'Tools', memory: 'Memories', files: 'Files', chat: 'Chat', results: 'Results', summary: 'Summary',
}

/** Share of the window as a percent. Under 10% keeps one decimal so a small share does not round to 0. */
export function pctOf(n: number, window: number): string {
  const p = window > 0 ? (Math.max(0, n) / window) * 100 : 0
  return `${p < 10 ? String(Math.round(p * 10) / 10).replace(/\.0$/, '') : Math.round(p)}%`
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
    case 'tool': return { t: 'go', to: 'settings:connections' }
    case 'index': return { t: 'go', to: 'settings:advanced/tuning' }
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

export interface TocRow {
  kind: ContextKind | 'manifest' | 'request' | 'scope'
  label: string
  count: number
  tokens: number
  pct: string
}

const TOC_LABELS: Record<ContextKind | 'manifest' | 'request' | 'scope', string> = {
  system: 'System', tools: 'Tools', memory: 'Memory', files: 'Files',
  chat: 'History', results: 'Results', summary: 'Summary',
  manifest: 'Last turn', request: 'Request', scope: 'Scope',
}

export function tocRows(sources: ContextSource[], window: number, manifestCount: number): TocRow[] {
  const byKind = new Map<ContextKind, { count: number; tokens: number }>()
  for (const s of sources) {
    const e = byKind.get(s.kind) ?? { count: 0, tokens: 0 }
    e.count++; e.tokens += s.tokens; byKind.set(s.kind, e)
  }
  const kinds: ContextKind[] = ['system', 'tools', 'memory', 'files', 'chat', 'results', 'summary']
  const rows: TocRow[] = []
  for (const k of kinds) {
    const e = byKind.get(k)
    if (!e) continue
    rows.push({ kind: k, label: TOC_LABELS[k], count: e.count, tokens: e.tokens, pct: pctOf(e.tokens, window) })
  }
  rows.push({ kind: 'manifest', label: TOC_LABELS.manifest, count: manifestCount, tokens: 0, pct: '—' })
  rows.push({ kind: 'request', label: TOC_LABELS.request, count: 0, tokens: 0, pct: '—' })
  rows.push({ kind: 'scope', label: TOC_LABELS.scope, count: 0, tokens: 0, pct: '—' })
  return rows
}
