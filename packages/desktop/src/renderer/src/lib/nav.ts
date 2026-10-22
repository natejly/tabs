export const VIEWS = ['chat', 'inbox', 'tasks', 'routines', 'library', 'apps', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'devices', 'plugins', 'usage', 'activity', 'models', 'context', 'providers', 'server', 'approvals', 'limits', 'crew', 'computers'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Tweaker mode is on. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['models', 'context', 'providers', 'server', 'approvals', 'limits', 'crew', 'computers']

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>' (bare 'settings' keeps the current page). */
export const settingsPage = (target: string): SettingsPage | null => {
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9) : ''
  return isPage(p) ? p : null
}

/** 'settings:apps' moved out of Settings: it opens the Apps view. */
export const viewTarget = (target: string): string => (target === 'settings:apps' ? 'apps' : target)
