import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Apps > Your Chrome still renders the Chrome connection section after the plugin move', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  await expect(page.getByRole('region', { name: 'Chrome connection', exact: true })).toBeVisible()
})
