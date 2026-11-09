import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('morning briefing, quick checks and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Notifications') // the morning note sits with the briefings card
  await expect(page.getByRole('region', { name: 'Morning briefing', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // under More
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toBeVisible()

  await openSettingsPage(page, 'Appearance')
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()

  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Notifications') // the morning note sits with the briefings card
  await expect(page.getByRole('region', { name: 'Morning briefing', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // under More
  await expect(page.getByLabel('Quick check model')).toBeVisible()
})
