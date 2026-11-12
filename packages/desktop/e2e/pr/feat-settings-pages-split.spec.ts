import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const PLAIN = ['General', 'Appearance', 'Models', 'Bots', 'Voice', 'Memory', 'Connections', 'Notifications', 'Privacy & Approvals', 'Usage']
const open = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const nav = (env: { app: { evaluate: (...a: never[]) => Promise<unknown> } }, target: string) =>
  (env.app as unknown as { evaluate: (f: unknown, t: string) => Promise<void> }).evaluate(({ BrowserWindow }: { BrowserWindow: { getAllWindows(): { webContents: { getURL(): string; send(c: string, t: string): void } }[] } }, t: string) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', t)
  }, target)

test('plain mode lists the ten pages in order', async ({ page }) => {
  await open(page)
  await expect(page.locator('.set-nav [role=tab]')).toHaveText(PLAIN)
})

test('General has no voice rows; Voice has the Voice select and Wake word', async ({ page }) => {
  await openSettingsPage(page, 'General')
  const s = page.locator('.settings-page')
  await expect(s.getByLabel('Timezone')).toBeVisible()
  await expect(s.getByText('Wake word', { exact: true })).toHaveCount(0)
  await expect(s.locator('.set-row-label', { hasText: /^Voice$/ })).toHaveCount(0)
  await openSettingsPage(page, 'Voice')
  await expect(s.getByRole('combobox', { name: 'Voice', exact: true })).toBeVisible()
  await expect(s.getByRole('switch', { name: 'Wake word' })).toBeVisible()
})

test('Models: Connect before Default model; no Routines or Usage. Bots: Routines. Usage: Spending caps', async ({ page }) => {
  await openSettingsPage(page, 'Models')
  const s = page.locator('.settings-page')
  await expect(s.getByRole('combobox', { name: 'Default model', exact: true })).toBeVisible()
  const heads = await s.locator('h2.sec-title').allTextContents()
  expect(heads.findIndex((h) => h.startsWith('Connect')), heads.join(' | ')).toBeGreaterThanOrEqual(0)
  expect(heads.findIndex((h) => h.startsWith('Connect'))).toBeLessThan(heads.findIndex((h) => h.startsWith('Default model')))
  await expect(s.getByRole('heading', { name: /Routines/ })).toHaveCount(0)
  await expect(s.getByRole('heading', { name: 'Spending caps' })).toHaveCount(0)
  await openSettingsPage(page, 'Bots')
  await expect(s.getByRole('heading', { name: /Routines/ }).first()).toBeVisible()
  await expect(s.getByRole('combobox', { name: 'Default model', exact: true })).toHaveCount(0)
  await openSettingsPage(page, 'Usage')
  await expect(s.getByRole('heading', { name: 'Spending caps' })).toBeVisible()
})

for (const [target, label] of [['settings:voice', 'Voice'], ['settings:usage', 'Usage'], ['settings:providers', 'Models'], ['settings:routines', 'Bots'], ['settings:models', 'Models']] as const) {
  test(`navigate ${target} opens ${label}`, async ({ page, env }) => {
    await open(page)
    await nav(env as never, target)
    await expect(page.locator('.set-nav').getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true')
  })
}
