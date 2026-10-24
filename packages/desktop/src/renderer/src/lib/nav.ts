import { SURFACES, type Mode, type Surface } from '@boathouse/protocol'

export const VIEWS = ['chat', 'inbox', 'library', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'appearance', 'memory', 'computer', 'apps', 'devices', 'usage', 'activity', 'routines', 'models', 'context', 'approvals', 'limits', 'system', 'loop'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Tweaker mode is on. They sit in the Tweaker group. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['models', 'context', 'approvals', 'limits', 'system', 'loop']
/** Hidden when Tweaker mode is off, and left in the main list when it is on. */
export const PLAIN_HIDDEN: readonly SettingsPage[] = ['memory', 'computer', 'usage', 'activity', 'routines']

/** Settings pages for this mode. Tweaker mode keeps the full list. */
export function visibleSettingsPages(advanced: boolean): SettingsPage[] {
  return SETTINGS_PAGES.filter((p) => advanced || (!ADVANCED_PAGES.includes(p) && !PLAIN_HIDDEN.includes(p)))
}

export const AUTONOMY: { id: Mode; label: string }[] = [
  { id: 'needs-approval', label: 'Ask me first' },
  { id: 'auto-review', label: 'Review, then act' },
  { id: 'always-allow', label: 'Act on its own' },
  { id: 'blocked', label: "Don't act" },
]
/** One posture when every surface agrees; 'mixed' when Tweaker mode set them apart. */
export function autonomyOf(modes: Record<Surface, Mode>): Mode | 'mixed' {
  const vals = SURFACES.map((s) => modes[s])
  return vals.every((v) => v === vals[0]) ? vals[0]! : 'mixed'
}

/** Retired page ids still resolve (deep links, persisted choice). 'plugins' merged into 'apps'; tasks into routines. */
const ALIASES: Record<string, SettingsPage> = { plugins: 'apps', providers: 'models', crew: 'limits', server: 'system', computers: 'system', tasks: 'routines' }
/** Page for a (possibly retired) id, or null. */
export const resolvePage = (p: string): SettingsPage | null => (isPage(p) ? p : ALIASES[p] ?? null)

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>' (bare 'settings' keeps the current page). */
export const settingsPage = (target: string): SettingsPage | null => {
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9) : ''
  return resolvePage(p)
}

/** Retired top-level views now open a Settings page. */
export const viewTarget = (target: string): string =>
  target === 'apps' ? 'settings:apps'
  : target === 'tasks' || target === 'routines' ? 'settings:routines'
  : target
