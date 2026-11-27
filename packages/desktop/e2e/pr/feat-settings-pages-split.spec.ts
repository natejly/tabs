import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { PAGE_LABELS, openBotSettings, openSettingsPage } from '../settingsNav'

// Appearance and Notifications were folded into General and Connections.
const PLAIN = Object.values(PAGE_LABELS).slice(0, 6)
const open = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const nav = (env: { app: { evaluate: (...a: never[]) => Promise<unknown> } }, target: string) =>
  (env.app as unknown as { evaluate: (f: unknown, t: string) => Promise<void> }).evaluate(({ BrowserWindow }: { BrowserWindow: { getAllWindows(): { webContents: { getURL(): string; send(c: string, t: string): void } }[] } }, t: string) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', t)
  }, target)

test('plain mode lists the six pages in order', async ({ page }) => {
  await open(page)
  await expect(page.locator('.set-nav [role=tab]')).toHaveText(PLAIN)
})

test('General has no voice rows; Shortcuts has the quick entry shortcut and no voice rows', async ({ page }) => {
  await openSettingsPage(page, 'General')
  const s = page.locator('.settings-page')
  await expect(s.getByLabel('Timezone')).toHaveCount(0) // Timezone moved to Advanced
  await expect(s.getByText('Wake word', { exact: true })).toHaveCount(0)
  await expect(s.locator('.set-row-label', { hasText: /^Voice$/ })).toHaveCount(0)
  await openSettingsPage(page, 'Advanced')
  await expect(s.getByLabel('Timezone')).toBeVisible()
  await openSettingsPage(page, 'Shortcuts')
  await expect(s.getByRole('button', { name: /^Quick entry shortcut/ })).toBeVisible()
  await expect(s.getByRole('switch', { name: 'Wake word' })).toHaveCount(0)
})

test('Models: Models before Connect; no Routines or Usage. Routines are on the Bot. Spending: Daily limits', async ({ page }) => {
  await openSettingsPage(page, 'Models')
  const s = page.locator('.settings-page')
  await expect(s.getByRole('combobox', { name: 'Main model', exact: true })).toBeVisible()
  const heads = await s.locator('h2.sec-title').allTextContents()
  expect(heads.findIndex((h) => h.startsWith('Connect')), heads.join(' | ')).toBeGreaterThanOrEqual(0)
  expect(heads.findIndex((h) => h === 'Models')).toBeLessThan(heads.findIndex((h) => h.startsWith('Connect'))) // Main and Background model sit on top
  await expect(s.getByRole('heading', { name: /Routines/ })).toHaveCount(0)
  await expect(s.getByRole('heading', { name: 'Spending' })).toBeVisible() // the daily limits are the Spending section here
  await openBotSettings(page, 'routines')
  await expect(page.getByTestId('bot-settings').getByRole('heading', { name: /Routines/ }).first()).toBeVisible()
  await expect(page.getByTestId('bot-settings').getByRole('combobox', { name: 'Main model', exact: true })).toHaveCount(0)
})

for (const [target, label] of [['settings:voice', 'Shortcuts'], ['settings:usage', 'Models'], ['settings:models', 'Models']] as const) {
  test(`navigate ${target} opens ${label}`, async ({ page, env }) => {
    await open(page)
    await nav(env as never, target)
    await expect(page.locator('.set-nav').getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true')
  })
}
