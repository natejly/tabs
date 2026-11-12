import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('meeting cards, quick checks and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Bots') // the meeting cards sit with the briefings card
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models & accounts')
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toHaveCount(0) // the model picker is Dev mode only

  await openSettingsPage(page, 'Appearance')
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()

  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Bots') // the meeting cards sit with the briefings card
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models & accounts')
  await expect(page.getByLabel('Quick check model')).toBeVisible()
})
