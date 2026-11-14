import { PERMISSION_STEPS, SURFACES, autonomyPatch, type Autonomy, type Mode, type Surface } from '@boathouse/protocol'

export const VIEWS = ['chat', 'library', 'settings'] as const
export type View = (typeof VIEWS)[number]

/** Eight everyday sections, then five Dev-only pages (friction/settings-ia-1112.md). */
export const SETTINGS_PAGES = ['general', 'models', 'bots', 'voice', 'memory', 'connections', 'privacy', 'usage', 'advanced/tuning', 'advanced/engines', 'advanced/computer', 'advanced/server', 'advanced/logs'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** Pages only listed when Dev mode is on. They sit in the Dev mode group. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['advanced/tuning', 'advanced/engines', 'advanced/computer', 'advanced/server', 'advanced/logs']

/** Settings pages for this mode. Dev mode keeps the full list. */
export function visibleSettingsPages(advanced: boolean): SettingsPage[] {
  return SETTINGS_PAGES.filter((p) => advanced || !ADVANCED_PAGES.includes(p))
}

/** Page to render: a listed page, else General. */
export function currentSettingsPage(page: string, listed: readonly string[]): SettingsPage {
  return listed.includes(page) && isPage(page) ? page : 'general'
}

/** Per-surface modes (Dev mode only): the three scale labels from PERMISSION_STEPS, plus Blocked. */
export const AUTONOMY: { id: Mode; label: string }[] = [
  { id: 'needs-approval', label: PERMISSION_STEPS[0].label },
  { id: 'auto-review', label: PERMISSION_STEPS[1].label },
  { id: 'always-allow', label: PERMISSION_STEPS[2].label },
  { id: 'blocked', label: "Don't act" },
]
/** One posture when every surface agrees; 'mixed' when Dev mode set them apart. */
export function autonomyOf(modes: Record<Surface, Mode>): Mode | 'mixed' {
  const vals = SURFACES.map((s) => modes[s])
  return vals.every((v) => v === vals[0]) ? vals[0]! : 'mixed'
}

/** Every page id the app has ever had still resolves (deep links, persisted choice, plugin and server `navigate` targets). Activity lives in Privacy so plain mode keeps Undo. */
export const ALIASES: Record<string, SettingsPage> = {
  autonomy: 'privacy', approvals: 'privacy', activity: 'privacy',
  apps: 'connections', plugins: 'connections', devices: 'connections',
  providers: 'models', routines: 'bots', tasks: 'bots',
  health: 'advanced/logs', system: 'advanced/server', server: 'advanced/server',
  computer: 'advanced/computer', computers: 'advanced/computer',
  context: 'advanced/tuning', limits: 'advanced/tuning', crew: 'advanced/tuning', 'advanced/context': 'advanced/tuning', 'advanced/loop': 'advanced/tuning',
  appearance: 'general', notifications: 'connections', briefings: 'bots', checkins: 'bots', 'advanced/voice': 'advanced/engines',
  loop: 'advanced/logs', rawhealth: 'advanced/logs',
}
/** Page for a (possibly retired) id, or null. */
export const resolvePage = (p: string): SettingsPage | null => (isPage(p) ? p : ALIASES[p] ?? null)

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>' (bare 'settings' keeps the current page). */
export const settingsPage = (target: string): SettingsPage | null => {
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9) : ''
  return resolvePage(p)
}

/** Retired top-level views now open a Settings page (or the chat). */
export const viewTarget = (target: string): string =>
  target === 'inbox' || target.startsWith('inbox/') ? 'chat' // the Inbox is gone: an old phone link opens the main Bot's chat
  : target === 'apps' ? 'settings:connections'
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

/** The level shown on Settings > Privacy: the level itself unless the owner overrides the switches by hand, then 'custom' once they no longer match its preset. */
export function displayedAutonomy(s: { autonomy: Autonomy; autonomyOverride?: boolean; approvalModes: Record<Surface, Mode>; assistant: { decide: boolean }; autoReview?: { isEnabled: boolean } }): Autonomy | 'custom' {
  if (!s.autonomyOverride) return s.autonomy
  const p = autonomyPatch(s.autonomy)
  const same = s.assistant.decide === p.assistant.decide && (s.autoReview?.isEnabled ?? true) === p.autoReview.isEnabled && SURFACES.every((x) => s.approvalModes[x] === p.approvalModes[x])
  return same ? s.autonomy : 'custom'
}
