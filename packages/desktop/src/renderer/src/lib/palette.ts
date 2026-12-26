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
  if (h.kind === 'memory') return { to: 'nav', page: 'settings:memory', reveal: `memory-${h.id}`, agentId: h.agentId } // opens that Bot's editor on its Memory tab
  if (h.kind === 'library') {
    const item = h.open && panelItemOf({ title: h.title, open: h.open } as never)
    return item ? { to: 'panel', item, agentId: h.agentId } : h.external ? { to: 'external', url: h.external.url } : undefined
  }
  const code = h.kind === 'task' && h.agentId ? tasks.find((t) => t.id === h.id && t.kind === 'cli') : undefined
  if (code) return { to: 'chat', agentId: h.agentId! } // a coding task is a card in its Bot's chat
  return { to: 'nav', page: 'settings:bots', reveal: `${h.kind}-${h.id}` }
}

const LABELS: Record<SettingsPage, string> = {
  general: 'General', appearance: 'Appearance', chat: 'Chat', browser: 'Browser', backends: 'Serving', models: 'Models', tools: 'Tools', safety: 'Safety', connections: 'Connections', integrations: 'Integrations', shortcuts: 'Keybindings', voice: 'Voice', snapshots: 'SnapShots', archive: 'Archive', advanced: 'Advanced', labs: 'Labs', about: 'About',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Plugins', 'advanced/server': 'Server & logs',
}

/** Every Settings page as a ⌘K command; Dev-only pages need Dev mode. */
export function settingsEntries(dev: boolean): { id: SettingsPage; label: string }[] {
  return SETTINGS_PAGES.filter((p) => dev || !ADVANCED_PAGES.includes(p)).map((id) => ({ id, label: `${LABELS[id]} settings` }))
}

/** ⌘K > "Serving settings…": opens Settings > Serving. */
export const SWITCH_BACKEND = { id: 'switch-backend', label: 'Serving settings…', run: 'settings:backends', keywords: 'server home remote local pair machine computer linux' } as const
