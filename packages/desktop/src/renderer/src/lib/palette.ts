import { fuzzyMatch } from './groupEntries'
import { ADVANCED_PAGES, SETTINGS_PAGES, type SettingsPage } from './nav'

export const SECTIONS = ['Bots', 'Chats', 'Files', 'Tasks', 'Routines', 'Actions', 'Apps', 'Settings'] as const

/** Flat keyboard order with a header flag on the first row of each non-empty section. */
export function layout<T>(sections: { label: string; items: T[] }[]): { label: string; first: boolean; item: T }[] {
  return sections.flatMap((s) => s.items.map((item, i) => ({ label: s.label, first: i === 0, item })))
}

/** Hands-free voice, templates, edit, resume setup and the like: typed search only. The empty palette stays bots, New bot/crew and Memory. */
export function paletteCmds<T extends { label: string; run: string }>(all: T[], query: string, voiceOn: boolean): T[] {
  const q = query.trim()
  if (!q) return []
  return all.filter((c) => (voiceOn || c.run !== 'talk') && (c.run === 'start-task' || fuzzyMatch(query, c.label) >= 0))
}

const LABELS: Record<SettingsPage, string> = {
  general: 'General', appearance: 'Appearance', memory: 'Memory', computer: 'Computer', apps: 'Apps', devices: 'Devices', usage: 'Usage', activity: 'Activity',
  routines: 'Routines', models: 'Models', context: 'Context', approvals: 'Approvals & review', limits: 'Limits', system: 'System', loop: 'Loop log',
}

/** Settings pages matching a typed query; Tweaker-only pages need Tweaker mode. */
export function settingsEntries(query: string, tweaker: boolean): { id: SettingsPage; label: string }[] {
  if (!query.trim()) return []
  return SETTINGS_PAGES.filter((p) => (tweaker || !ADVANCED_PAGES.includes(p)) && fuzzyMatch(query, `${LABELS[p]} settings`) >= 0).map((id) => ({ id, label: `${LABELS[id]} settings` }))
}
