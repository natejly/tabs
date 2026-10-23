export const VIEWS = ['chat', 'inbox', 'tasks', 'routines', 'library', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'apps', 'devices', 'usage', 'activity', 'models', 'context', 'approvals', 'limits', 'system'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Tweaker mode is on. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['models', 'context', 'approvals', 'limits', 'system']

/** Retired page ids still resolve (deep links, persisted choice). 'plugins' merged into 'apps'; the old 'apps' view is viewTarget. */
const ALIASES: Record<string, SettingsPage> = { plugins: 'apps', providers: 'models', crew: 'limits', server: 'system', computers: 'system' }
/** Page for a (possibly retired) id, or null. */
export const resolvePage = (p: string): SettingsPage | null => (isPage(p) ? p : ALIASES[p] ?? null)

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>' (bare 'settings' keeps the current page). */
export const settingsPage = (target: string): SettingsPage | null => {
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9) : ''
  return resolvePage(p)
}

/** The old 'apps' view is now Settings > Apps. */
export const viewTarget = (target: string): string => (target === 'apps' ? 'settings:apps' : target)
