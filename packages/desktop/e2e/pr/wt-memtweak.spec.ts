import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('meeting cards, quick checks and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Notifications') // the meeting cards sit with the briefings card
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // under More
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toHaveCount(0) // the model picker is Dev mode only

  await openSettingsPage(page, 'Appearance')
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()

  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Notifications') // the meeting cards sit with the briefings card
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // under More
  await expect(page.getByLabel('Quick check model')).toBeVisible()
})
