import type { Page } from '@playwright/test'
import { resolvePage, type SettingsPage } from '../src/renderer/src/lib/nav'

/** Tab labels, mirroring CORE_PAGES in pages/Settings.tsx (src/test/settingsNavLabels.test.ts keeps the two equal). */
export const PAGE_LABELS: Record<SettingsPage, string> = {
  general: 'General', models: 'Models & accounts', bots: 'Bots', voice: 'Voice & shortcuts', memory: 'Memory & files', connections: 'Connections', privacy: 'Approvals & privacy', usage: 'Usage',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & plugins', 'advanced/computer': 'Computers', 'advanced/server': 'Server', 'advanced/logs': 'Logs',
}
/** Page ids removed from lib/nav.ts ALIASES (nothing in the app sends them now); specs still say them. */
const LEGACY_IDS: Record<string, SettingsPage> = {
  autonomy: 'privacy', approvals: 'privacy', apps: 'connections', plugins: 'connections', devices: 'connections', providers: 'models', routines: 'bots', tasks: 'bots',
  system: 'advanced/server', server: 'advanced/server', computer: 'advanced/computer', computers: 'advanced/computer',
  context: 'advanced/tuning', limits: 'advanced/tuning', crew: 'advanced/tuning', 'advanced/context': 'advanced/tuning', 'advanced/loop': 'advanced/tuning',
  appearance: 'general', notifications: 'connections', briefings: 'bots', checkins: 'bots', 'advanced/voice': 'advanced/engines', loop: 'advanced/logs', rawhealth: 'advanced/logs',
}
/** Old tab names that are not old page ids. */
const OLD_LABELS: Record<string, string> = { looplog: 'loop', 'privacy&approvals': 'privacy', voiceengines: 'advanced/engines', agentloop: 'advanced/tuning' }

/** Page id for a current id, an old page id (lib/nav.ts aliases plus LEGACY_IDS) or an old tab label such as 'Raw health'. */
export function pageOf(idOrLabel: string): SettingsPage {
  const k = idOrLabel.toLowerCase().replace(/[\s_-]+/g, '')
  const p = resolvePage(idOrLabel) ?? LEGACY_IDS[idOrLabel] ?? resolvePage(OLD_LABELS[k] ?? k) ?? LEGACY_IDS[OLD_LABELS[k] ?? k] ?? (Object.entries(PAGE_LABELS).find(([, l]) => l.toLowerCase() === idOrLabel.toLowerCase())?.[0] as SettingsPage | undefined)
  if (!p) throw new Error(`openSettingsPage: no settings page for "${idOrLabel}"`)
  return p
}

/** Open Settings (if not already there) and go to the page an old or new id names, by clicking its nav label (or the narrow-window select). Dev-only pages need Dev mode on first. */
export async function openSettingsPage(page: Page, idOrLabel: string): Promise<void> {
  const label = PAGE_LABELS[pageOf(idOrLabel)]
  if (!(await page.locator('.settings-page').first().isVisible())) await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav, select[aria-label="Settings page"]').first().waitFor() // the nav renders a beat after the click: checking tab visibility first sent a wide window to the narrow select
  const tab = page.locator('.set-nav').getByRole('tab', { name: label, exact: true })
  if (await tab.isVisible()) await tab.click()
  else await page.getByLabel('Settings page', { exact: true }).selectOption({ label })
}
