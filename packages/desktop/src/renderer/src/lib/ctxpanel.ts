import type { ContextResponse, ContextSource, ManifestItem } from '@grokbot/protocol'
import type { PanelItem } from './panel'

export interface Slice { id: string; label: string; group: ContextSource['group'] | 'free'; tokens: number; pct: number }

/** The stacked bar: every source, then free space, as shares of the window (the server did the counting). */
export function slices(r: Pick<ContextResponse, 'sources' | 'window' | 'free'>): Slice[] {
  const win = Math.max(r.window, 1)
  const all = [...(r.sources ?? []).filter((s) => s.tokens > 0).map((s) => ({ id: s.id, label: s.label, group: s.group, tokens: s.tokens })), { id: 'free', label: 'Free space', group: 'free' as const, tokens: r.free ?? 0 }]
  return all.map((s) => ({ ...s, pct: Math.min(100, (s.tokens / win) * 100) }))
}

/** Share of the estimated request that sits in the cached prefix. */
export function cachedShare(sources: ContextSource[] | undefined): { cached: number; total: number; pct: number } {
  const total = (sources ?? []).reduce((n, s) => n + s.tokens, 0)
  const cached = (sources ?? []).reduce((n, s) => n + s.cachedTokens, 0)
  return { cached, total, pct: total ? Math.round((cached / total) * 100) : 0 }
}

export type Target =
  | { t: 'beside'; item: PanelItem }
  | { t: 'tab'; tab: 'Details' | 'Knowledge' }
  | { t: 'go'; to: string }

/** Where clicking a manifest item goes; null = nothing to open (a search, a stored output). */
export function targetOf(i: ManifestItem): Target | null {
  switch (i.kind) {
    case 'canvas': case 'doc': return { t: 'beside', item: { type: i.kind, id: i.id, title: i.label } }
    case 'file': return { t: 'beside', item: { type: 'file', id: i.id, title: i.label } }
    case 'memory': return { t: 'tab', tab: 'Details' }
    case 'skill': return { t: 'go', to: 'apps' }
    case 'tool': return { t: 'go', to: 'settings:plugins' }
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
