export const VIEWS = ['chat', 'inbox', 'tasks', 'routines', 'library', 'apps', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'devices', 'plugins', 'usage', 'activity', 'models', 'context', 'approvals', 'limits', 'system'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Tweaker mode is on. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['models', 'context', 'approvals', 'limits', 'system']

/** Retired page ids still resolve (deep links, persisted choice). 'apps' lives in viewTarget. */
const ALIASES: Record<string, SettingsPage> = { providers: 'models', crew: 'limits', server: 'system', computers: 'system' }
/** Page for a (possibly retired) id, or null. */
export const resolvePage = (p: string): SettingsPage | null => (isPage(p) ? p : ALIASES[p] ?? null)

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>' (bare 'settings' keeps the current page). */
export const settingsPage = (target: string): SettingsPage | null => {
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9) : ''
  return resolvePage(p)
}

/** 'settings:apps' moved out of Settings: it opens the Apps view. */
export const viewTarget = (target: string): string => (target === 'settings:apps' ? 'apps' : target)
