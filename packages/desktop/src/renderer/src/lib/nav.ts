import { msg } from '../../../shared/i18n'
import { macHost } from '../../../shared/platformWords'
import { PERMISSION_STEPS, SURFACES, autonomyPatch, chatStep, settingsEntry, stepOfAutonomy, type Autonomy, type Mode, type Surface } from '@tabs/protocol'

export const VIEWS = ['chat', 'library', 'settings'] as const
/** 'site' is a pinned site's own workspace (not a navigate target: only a pinned tile opens it). */
export type View = (typeof VIEWS)[number] | 'site'

/** The Settings nav groups and their order. `heading` false: the heading is left out (space only, read by screen readers). The Dev mode group lists ADVANCED_PAGES and shows only in Dev mode. */
export const SETTINGS_GROUPS: readonly { label: string; heading: boolean; pages: readonly SettingsPage[] }[] = [
  { label: msg('Preferences'), heading: false, pages: ['general', 'notifications', 'appearance', 'chat', 'browser', 'voice', 'shortcuts', 'snapshots'] },
  { label: msg('Agents'), heading: true, pages: ['models', 'safety', 'usage'] },
  { label: msg('Coding'), heading: true, pages: ['coding', 'coding/sessions', 'coding/git', 'coding/view', 'archive'] },
  { label: msg('Connections'), heading: true, pages: ['connections', 'backends'] },
  { label: msg('More'), heading: false, pages: ['data', 'advanced', 'labs', 'about'] },
  { label: msg('Dev mode'), heading: true, pages: ['advanced/tuning', 'advanced/engines', 'advanced/server'] },
]

/** Every Settings page id; SETTINGS_GROUPS gives the nav its order. A page id is never renamed (stored selections and old links hold it): `shortcuts` is Keybindings, `backends` is Serving, `coding` is Coding agents. The last three are Dev mode only. */
export const SETTINGS_PAGES = ['general', 'notifications', 'appearance', 'chat', 'browser', 'backends', 'models', 'coding', 'coding/sessions', 'coding/git', 'coding/view', 'usage', 'safety', 'connections', 'shortcuts', 'voice', 'snapshots', 'archive', 'data', 'advanced', 'labs', 'about', 'advanced/tuning', 'advanced/engines', 'advanced/server'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]
/** The Dev-only pages (the name is older than the plain Advanced page, which is listed for everyone). They sit in the Dev mode group. */
export const ADVANCED_PAGES: readonly SettingsPage[] = ['advanced/tuning', 'advanced/engines', 'advanced/server']

/** Settings pages for this mode. Dev mode keeps the full list. */
export function visibleSettingsPages(advanced: boolean): SettingsPage[] {
  return SETTINGS_PAGES.filter((p) => (advanced || !ADVANCED_PAGES.includes(p)) && (p !== 'snapshots' || macHost())) // SnapShots needs the Mac helper
}

/** Page to render: a listed page (a retired id from a stored selection counts as its new page), else General. */
export function currentSettingsPage(page: string, listed: readonly string[]): SettingsPage {
  const p = resolvePage(page)
  return p && listed.includes(p) ? p : 'general'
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

/** Retired page ids that something outside this repo's current code can still send or hold: `health` (the server's old digest link, stored in notification rows) and `activity` (the retired top-level target old links use). Every other legacy id was removed once nothing produced it; a stale stored page falls back to General. */
export const ALIASES: Record<string, SettingsPage> = {
  activity: 'safety', health: 'advanced/server', keybindings: 'shortcuts',
  // pages from before the five-page Settings; stored page ids and old links still land somewhere
  privacy: 'safety', tools: 'connections', integrations: 'connections', 'advanced/computer': 'advanced/engines', 'advanced/logs': 'advanced/server',
}
/** Bot editor tab a retired Settings page now lives on: bots and memory (and the routine and task links) belong to the Bot. */
const BOT_TABS: Record<string, BotTab> = { bots: 'routines', routines: 'routines', tasks: 'routines', memory: 'memory' }
export type BotTab = 'general' | 'permissions' | 'model' | 'proactivity' | 'context' | 'memory' | 'routines' | 'computer'
/** The Bot editor tab a navigate target opens (`settings:bots`, `settings:memory`, `routines`, `tasks`, or `bot:<tab>`), or null. */
export const botTabOf = (target: string): BotTab | null => {
  if (target === 'bot:spending') return 'general' // the tab was removed; an old link still opens the Bot
  if (target.startsWith('bot:')) { const t = target.slice(4); return ['general', 'permissions', 'model', 'proactivity', 'context', 'memory', 'routines', 'computer'].includes(t) ? (t as BotTab) : null }
  return BOT_TABS[target.startsWith('settings:') ? target.slice(9) : target] ?? null
}
/** Page for a (possibly retired) id, or null. */
export const resolvePage = (p: string): SettingsPage | null => (isPage(p) ? p : ALIASES[p] ?? null)

const isPage = (p: string): p is SettingsPage => (SETTINGS_PAGES as readonly string[]).includes(p)

/** Settings page a navigate target opens: 'usage' | 'activity' | 'settings:<page>[#<row id>]' (bare 'settings' keeps the current page). A named row wins over the page before it: the row may have moved since the link was written. */
export const settingsPage = (target: string): SettingsPage | null => {
  if (integrationTarget(target)) return 'connections'
  const p = target === 'usage' || target === 'activity' ? target : target.startsWith('settings:') ? target.slice(9).split('#')[0]! : ''
  const home = settingsEntry(settingsRow(target) ?? '')?.section
  return home && isPage(home) ? home : resolvePage(p)
}
/** The catalog id (a slug) in `settings:integrations/<id>[#row]`, the target the server's connect card and lapse notice emit; null for any other target or an id that is not a plain slug. */
export const integrationTarget = (target: string): string | null => {
  const m = /^settings:integrations\/([a-z0-9][a-z0-9-]{0,63})(?:#.*)?$/.exec(target)
  return m ? m[1]! : null
}
/** The registry row a `settings:<page>#<row id>` target points at, or null. */
export const settingsRow = (target: string): string | null => (target.startsWith('settings:') && target.includes('#') ? target.slice(target.indexOf('#') + 1) || null : null)

/** Retired top-level views now open a Settings page (or the chat). */
export const viewTarget = (target: string): string =>
  target === 'inbox' || target.startsWith('inbox/') ? 'chat' // the Inbox is gone: an old phone link opens the main Bot's chat
  : target === 'apps' ? 'settings:connections'
  : target

/** `connect:<app>[:<account id>]` (without the prefix → pass the rest): the app, and the account to reconnect when the link names one. */
export function parseConnect(rest: string): { id: string; account?: string } {
  const i = rest.indexOf(':')
  if (i < 0) return { id: rest }
  let account = rest.slice(i + 1)
  try { account = decodeURIComponent(account) } catch { /* keep as given */ }
  return { id: rest.slice(0, i), ...(account ? { account } : {}) }
}

/** The level shown on Settings > Safety: the level itself unless the owner overrides the switches by hand, then 'custom' once they no longer match its preset. */
export function displayedAutonomy(s: { autonomy: Autonomy; autonomyOverride?: boolean; approvalModes: Record<Surface, Mode>; assistant: { decide: boolean }; autoReview?: { isEnabled: boolean } }): Autonomy | 'custom' {
  if (!s.autonomyOverride) return s.autonomy
  const p = autonomyPatch(s.autonomy)
  const same = s.assistant.decide === p.assistant.decide && (s.autoReview?.isEnabled ?? true) === p.autoReview.isEnabled && SURFACES.every((x) => s.approvalModes[x] === p.approvalModes[x])
  return same ? s.autonomy : 'custom'
}

/** Bots whose own permission level differs from the global one (it wins over the global level in their chats). */
export function botsWithOwnLevel<A extends { kind: string; archived?: boolean; autonomy?: Autonomy; skipPermissions?: boolean; autoMode?: boolean }>(agents: readonly A[], global: Autonomy): A[] {
  return agents.filter((a) => a.kind === 'bot' && !a.archived && chatStep(a, global) !== stepOfAutonomy(global))
}
