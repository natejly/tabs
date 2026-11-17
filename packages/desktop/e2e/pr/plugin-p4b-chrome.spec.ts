import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

test('Apps > Your Chrome still renders the Chrome connection section after the plugin move', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page) // the built-in feature cards are Dev mode, on Engines & Macs
  await openSettingsPage(page, 'Engines & Macs')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  await expect(page.getByRole('region', { name: 'Chrome connection', exact: true })).toBeVisible()
})
