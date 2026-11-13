import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('meeting cards, the background model and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Bots') // the meeting cards sit with the briefings card
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await expect(page.getByRole('combobox', { name: 'Background model', exact: true })).toBeVisible() // quick checks run on it; no separate switch or picker any more
  await expect(page.getByLabel('Quick check model')).toHaveCount(0)

  await openSettingsPage(page, 'General') // Appearance is the Look and feel card on General
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Bots')
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Models')
  await expect(page.getByRole('combobox', { name: 'Background model', exact: true })).toBeVisible()
})
