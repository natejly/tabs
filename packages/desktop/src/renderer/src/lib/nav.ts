export const VIEWS = ['chat', 'inbox', 'library', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'apps', 'devices', 'usage', 'activity', 'routines', 'models', 'context', 'approvals', 'limits', 'system', 'loop'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Tweaker mode is on. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['models', 'context', 'approvals', 'limits', 'system', 'loop']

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
