import { SURFACES, autonomyPatch, type Autonomy, type Mode, type Surface } from '@boathouse/protocol'

export const VIEWS = ['chat', 'inbox', 'library', 'settings'] as const
export type View = (typeof VIEWS)[number]

export const SETTINGS_PAGES = ['general', 'autonomy', 'appearance', 'memory', 'computer', 'apps', 'devices', 'usage', 'activity', 'routines', 'models', 'context', 'limits', 'system', 'loop', 'health'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Dev mode is on. They sit in the Dev mode group. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['context', 'limits', 'loop', 'health']
/** Hidden when Dev mode is off, and left in the main list when it is on. */
export const PLAIN_HIDDEN: readonly SettingsPage[] = ['memory', 'computer', 'activity']

/** Settings pages for this mode. Dev mode keeps the full list. */
export function visibleSettingsPages(advanced: boolean): SettingsPage[] {
  return SETTINGS_PAGES.filter((p) => advanced || (!ADVANCED_PAGES.includes(p) && !PLAIN_HIDDEN.includes(p)))
}

/** Page to render: a listed page, or a plain-mode page that is hidden from the list but still opened by a link (Autonomy > View activity). */
export function currentSettingsPage(page: string, listed: readonly string[]): SettingsPage {
  return (listed.includes(page) || page === 'routines' || page === 'memory' || page === 'activity') && isPage(page) ? page : 'general'
}

export const AUTONOMY: { id: Mode; label: string }[] = [
  { id: 'needs-approval', label: 'Ask me first' },
  { id: 'auto-review', label: 'Review, then act' },
  { id: 'always-allow', label: 'Act on its own' },
  { id: 'blocked', label: "Don't act" },
]
/** One posture when every surface agrees; 'mixed' when Dev mode set them apart. */
export function autonomyOf(modes: Record<Surface, Mode>): Mode | 'mixed' {
  const vals = SURFACES.map((s) => modes[s])
  return vals.every((v) => v === vals[0]) ? vals[0]! : 'mixed'
}

/** Retired page ids still resolve (deep links, persisted choice). 'plugins' merged into 'apps'; tasks into routines. */
const ALIASES: Record<string, SettingsPage> = { plugins: 'apps', providers: 'models', crew: 'limits', server: 'system', computers: 'system', tasks: 'routines', approvals: 'autonomy' }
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

/** `connect:<app>[:<account id>]` (without the prefix → pass the rest): the app, and the account to reconnect when the link names one. */
export function parseConnect(rest: string): { id: string; account?: string } {
  const i = rest.indexOf(':')
  if (i < 0) return { id: rest }
  let account = rest.slice(i + 1)
  try { account = decodeURIComponent(account) } catch { /* keep as given */ }
  return { id: rest.slice(0, i), ...(account ? { account } : {}) }
}

/** The level shown on Settings > Autonomy: the level itself unless the owner overrides the switches by hand, then 'custom' once they no longer match its preset. */
export function displayedAutonomy(s: { autonomy: Autonomy; autonomyOverride?: boolean; approvalModes: Record<Surface, Mode>; assistant: { decide: boolean }; autoReview?: { isEnabled: boolean } }): Autonomy | 'custom' {
  if (!s.autonomyOverride) return s.autonomy
  const p = autonomyPatch(s.autonomy)
  const same = s.assistant.decide === p.assistant.decide && (s.autoReview?.isEnabled ?? true) === p.autoReview.isEnabled && SURFACES.every((x) => s.approvalModes[x] === p.approvalModes[x])
  return same ? s.autonomy : 'custom'
}
