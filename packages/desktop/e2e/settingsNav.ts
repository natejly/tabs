import type { Locator, Page } from '@playwright/test'
import { resolvePage, type SettingsPage } from '../src/renderer/src/lib/nav'

/** Tab labels, mirroring CORE_PAGES in pages/Settings.tsx (src/test/settingsNavHelper.test.ts keeps the two equal). */
export const PAGE_LABELS: Record<SettingsPage, string> = {
  general: 'General', notifications: 'Notifications', appearance: 'Appearance', chat: 'Chat', browser: 'Browser', backends: 'Serving', models: 'Models',
  coding: 'Coding agents', 'coding/sessions': 'Sessions', 'coding/git': 'Projects & Git', 'coding/view': 'Diffs & terminal',
  usage: 'Usage', safety: 'Safety', connections: 'Connections', shortcuts: 'Keybindings', voice: 'Voice', snapshots: 'SnapShots', archive: 'Archive', data: 'Backup & storage', advanced: 'Advanced', labs: 'Labs', about: 'About',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & plugins', 'advanced/server': 'Server & logs',
}
/** Page ids removed from lib/nav.ts ALIASES (nothing in the app sends them now); specs still say them. Ids that moved onto the Bot are in BOT_IDS. */
const LEGACY_IDS: Record<string, SettingsPage> = {
  autonomy: 'safety', approvals: 'safety', 'approvals&privacy': 'safety', approvalsprivacy: 'safety', privacyapprovals: 'safety', apps: 'connections', plugins: 'connections', devices: 'backends', providers: 'models', modelsaccounts: 'models',
  system: 'advanced/server', server: 'advanced/server', computer: 'advanced/engines', computers: 'advanced/engines', enginesplugins: 'advanced/engines', 'engines&plugins': 'advanced/engines',
  context: 'advanced/tuning', limits: 'advanced/tuning', crew: 'advanced/tuning', 'advanced/context': 'advanced/tuning', 'advanced/loop': 'advanced/tuning',
  'advanced/voice': 'advanced/engines', loop: 'advanced/server', rawhealth: 'advanced/server', looplog: 'advanced/server', logs: 'advanced/server',
}
/** Settings that live on the Bot now: the Bot editor tab to open instead. */
export const BOT_IDS: Record<string, string> = { bots: 'routines', routines: 'routines', tasks: 'routines', checkins: 'routines', briefings: 'routines', memory: 'memory', memoryfiles: 'memory' }
/** Old tab names that are not old page ids. */
const OLD_LABELS: Record<string, string> = { looplog: 'loop', 'privacy&approvals': 'privacy', voiceengines: 'advanced/engines', agentloop: 'advanced/tuning' }

/** Page id for a current id, an old page id (lib/nav.ts aliases plus LEGACY_IDS) or an old tab label such as 'Raw health'. */
export function pageOf(idOrLabel: string): SettingsPage {
  const k = idOrLabel.toLowerCase().replace(/[\s_-]+/g, '')
  const p = resolvePage(idOrLabel) ?? LEGACY_IDS[idOrLabel] ?? LEGACY_IDS[k] ?? resolvePage(OLD_LABELS[k] ?? k) ?? LEGACY_IDS[OLD_LABELS[k] ?? k] ?? (Object.entries(PAGE_LABELS).find(([, l]) => l.toLowerCase() === idOrLabel.toLowerCase())?.[0] as SettingsPage | undefined)
  if (!p) throw new Error(`openSettingsPage: no settings page for "${idOrLabel}"`)
  return p
}

/** Click Settings unless it is already open. Settings is a modal: the rail button is aria-current=page from the click, a beat before the scrim and `.settings-page` render, and a second click would hit the scrim. */
async function ensureSettingsOpen(page: Page): Promise<void> {
  const btn = page.getByRole('button', { name: 'Settings', exact: true })
  if ((await btn.getAttribute('aria-current')) !== 'page' && !(await page.locator('.settings-scrim').count())) await btn.click()
}

/** Open Settings (if not already there) and go to the page an old or new id names, by clicking its nav label (or the narrow-window select). Dev-only pages need Dev mode on first. */
export async function openSettingsPage(page: Page, idOrLabel: string): Promise<void> {
  const bot = BOT_IDS[idOrLabel.toLowerCase().replace(/[\s_&-]+/g, '')]
  if (bot) return openBotSettings(page, bot as 'routines' | 'memory')
  const label = PAGE_LABELS[pageOf(idOrLabel)]
  await ensureSettingsOpen(page)
  await page.locator('.set-nav:visible, select[aria-label="Settings page"]:visible').first().waitFor() // the nav renders a beat after the click: checking tab visibility first sent a wide window to the narrow select
  const tab = page.locator('.set-nav').getByRole('tab', { name: label, exact: true })
  if (await tab.isVisible()) await tab.click()
  else await page.getByLabel('Settings page', { exact: true }).selectOption({ label })
  await openFolds(page)
}

/** Open the page's "More" folds, so a spec reaches a rarely used row as before it was folded. Blocks that load late get a second look. */
export async function openFolds(page: Page): Promise<void> {
  await page.locator('.settings-page').waitFor()
  await page.locator('.settings-page details[data-setting="general.phone-setup"]:not([open])').evaluateAll((els) => els.forEach((e) => ((e as HTMLDetailsElement).open = true)))
  const folds = page.locator('.settings-page [data-more] .more-toggle[aria-expanded=false]')
  for (let i = 0; i < 2; i++) {
    await folds.evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
    await page.waitForTimeout(150)
  }
}

/** Open a Bot's settings tab (what used to be the Bots and Memory pages) through Settings search, the way an owner finds it: the row's name, then its result. */
export async function openBotSettings(page: Page, tab: 'routines' | 'memory' | 'model' | 'permissions'): Promise<void> {
  const q = { routines: 'Routines', memory: 'Search memories', model: 'Bot models', permissions: 'Standing permissions' }[tab]
  await ensureSettingsOpen(page)
  await page.getByRole('combobox', { name: 'Search settings' }).fill(q)
  await page.getByRole('option').filter({ hasText: 'On each Bot' }).first().click() // Dev mode adds rows on Agent tuning that can rank first
  await page.getByTestId('bot-settings').getByRole('tab').first().waitFor()
}

/** Settings > Usage. */
export async function openUsage(page: Page): Promise<void> {
  await openSettingsPage(page, 'usage')
}

/** Turn Dev mode on (its switch is on Labs), leaving Settings open on that page. */
export async function enableDevMode(page: Page): Promise<void> {
  await openSettingsPage(page, 'Labs')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if ((await dev.getAttribute('aria-checked')) !== 'true') await dev.click()
}

/** Settings is a window over the app: close it to reach the sidebar again. */
export async function closeSettings(page: Page): Promise<void> {
  await page.locator('.settings-scrim').click({ position: { x: 4, y: 4 } })
  await page.locator('.settings-scrim').waitFor({ state: 'detached' })
}

/** Open one Bot's editor (its rail menu, Bot settings) on a tab: where per-Bot memory and routines live now. */
export async function openBotEditor(page: Page, botId: string, tab: 'General' | 'Permissions' | 'Model' | 'Proactivity' | 'Memory' | 'Routines' = 'General'): Promise<void> {
  await page.locator(`.rail-bot[data-id="${botId}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  await openBotTab(page.getByTestId('bot-settings'), tab)
}

/** One tab of the open Bot settings. Permissions and Model are behind Advanced until it is pressed. */
export async function openBotTab(settings: Locator, tab: string): Promise<void> {
  await settings.getByRole('tab').first().waitFor()
  const to = settings.getByRole('tab', { name: tab, exact: true })
  if (!(await to.count())) await settings.getByRole('button', { name: 'Advanced', exact: true }).click()
  await to.click()
}

/** The coding engine rows are on Settings > Coding agents, with the rarely used ones in its More group. */
export async function openCodingAgents(page: Page): Promise<void> {
  await openSettingsPage(page, 'coding')
}
