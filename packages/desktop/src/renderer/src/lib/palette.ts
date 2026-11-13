import type { SearchHit } from '@boathouse/protocol'
import { panelItemOf } from './library'
import type { PanelItem } from './panel'
import { ADVANCED_PAGES, SETTINGS_PAGES, type SettingsPage } from './nav'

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
  if (code) return { to: 'chat', agentId: h.agentId! } // a coding task is a card in its Bot's chat
  return { to: 'nav', page: 'settings:routines', reveal: `${h.kind}-${h.id}` }
}

const LABELS: Record<SettingsPage, string> = {
  general: 'General', models: 'Models & accounts', bots: 'Bots', voice: 'Voice & shortcuts', memory: 'Memory & files', connections: 'Connections', privacy: 'Approvals & privacy', usage: 'Usage',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & plugins', 'advanced/computer': 'Computers', 'advanced/server': 'Server', 'advanced/logs': 'Logs',
}

/** Every Settings page as a ⌘N command; Dev-only pages need Dev mode. */
export function settingsEntries(dev: boolean): { id: SettingsPage; label: string }[] {
  return SETTINGS_PAGES.filter((p) => dev || !ADVANCED_PAGES.includes(p)).map((id) => ({ id, label: `${LABELS[id]} settings` }))
}
