import type { SearchHit } from '@boathouse/protocol'
import { fuzzyMatch } from './groupEntries'
import { panelItemOf } from './library'
import type { PanelItem } from './panel'
import { ADVANCED_PAGES, SETTINGS_PAGES, type SettingsPage } from './nav'

/** Typed-search groups in display order. */
export const HIT_GROUPS: { kind: SearchHit['kind']; label: string }[] = [
  { kind: 'chat', label: 'Chats' },
  { kind: 'file', label: 'Files' },
  { kind: 'library', label: 'Library' },
  { kind: 'memory', label: 'Memory' },
  { kind: 'task', label: 'Tasks' },
  { kind: 'routine', label: 'Routines' },
]
export const SECTIONS = ['Bots', ...HIT_GROUPS.map((g) => g.label), 'Actions', 'Apps', 'Settings'] as const

export type HitTarget =
  | { to: 'chat'; agentId: string; entryId?: string; pane?: string; focus?: string }
  | { to: 'panel'; item: PanelItem; agentId?: string }
  | { to: 'external'; url: string }
  | { to: 'nav'; page: string; reveal?: string; agentId?: string }

/** How a search hit opens; undefined when it has nowhere to go. */
export function hitTarget(h: SearchHit, tasks: { id: string; kind: string; handle?: string }[] = []): HitTarget | undefined {
  if (h.kind === 'chat') return h.agentId ? { to: 'chat', agentId: h.agentId, entryId: h.entryId } : undefined
  if (h.kind === 'file') return h.fileType ? { to: 'panel', item: { type: h.fileType, id: h.id, title: h.title, version: h.version }, agentId: h.agentId } : undefined
  if (h.kind === 'memory') return { to: 'nav', page: 'settings:memory', reveal: `memory-${h.id}`, agentId: h.agentId }
  if (h.kind === 'library') {
    const item = h.open && panelItemOf({ title: h.title, open: h.open } as never)
    return item ? { to: 'panel', item, agentId: h.agentId } : h.external ? { to: 'external', url: h.external.url } : undefined
  }
  const code = h.kind === 'task' && h.agentId ? tasks.find((t) => t.id === h.id && t.kind === 'cli') : undefined
  if (code) return { to: 'chat', agentId: h.agentId!, pane: 'Coding', focus: code.handle?.startsWith('claude-code:') ? code.handle.slice('claude-code:'.length) : code.id } // a coding task lives in its Bot's Coding tab
  return { to: 'nav', page: 'settings:routines', reveal: `${h.kind}-${h.id}` }
}

/** Flat keyboard order with a header flag on the first row of each non-empty section. */
export function layout<T>(sections: { label: string; items: T[] }[]): { label: string; first: boolean; item: T }[] {
  return sections.flatMap((s) => s.items.map((item, i) => ({ label: s.label, first: i === 0, item })))
}

/** Hands-free voice, templates, edit, resume setup and the like: typed search only. The empty palette stays bots, New bot/crew and Memory. */
export function paletteCmds<T extends { label: string; run: string; keywords?: string }>(all: T[], query: string, voiceOn: boolean): T[] {
  const q = query.trim()
  if (!q) return []
  // keywords match as a substring, not fuzzy, so an alias word adds no noise to unrelated queries
  return all.filter((c) => (voiceOn || c.run !== 'talk') && (c.run === 'start-task' || fuzzyMatch(query, c.label) >= 0 || !!c.keywords?.includes(q.toLowerCase())))
}

/** Stop all / Resume only on a deliberate prefix of its label (3+ chars), never a fuzzy hit: Enter on a stray query must not halt everything. */
export function killCommand<T extends { label: string }>(query: string, halted: boolean, stop: T, resume: T): T | null {
  const q = query.trim().toLowerCase()
  const c = halted ? resume : stop
  return q.length >= 3 && c.label.toLowerCase().startsWith(q) ? c : null
}

const LABELS: Record<SettingsPage, string> = {
  general: 'General', appearance: 'Appearance', bots: 'Bots & Models', memory: 'Memory', connections: 'Connections', notifications: 'Notifications', privacy: 'Privacy & Approvals',
  'advanced/context': 'Context', 'advanced/loop': 'Agent loop', 'advanced/computer': 'Computer', 'advanced/engines': 'Engines & plugins', 'advanced/voice': 'Voice engines', 'advanced/server': 'Server', 'advanced/logs': 'Logs',
}

/** Settings pages matching a typed query; Dev-only pages need Dev mode. */
export function settingsEntries(query: string, dev: boolean): { id: SettingsPage; label: string }[] {
  if (!query.trim()) return []
  return SETTINGS_PAGES.filter((p) => (dev || !ADVANCED_PAGES.includes(p)) && fuzzyMatch(query, `${LABELS[p]} settings`) >= 0).map((id) => ({ id, label: `${LABELS[id]} settings` }))
}
