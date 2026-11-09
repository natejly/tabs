import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Apps > Vault renders its secrets list or empty state', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Vault/ }).first().click()
  await expect(page.getByRole('button', { name: /Add secret/ })).toBeVisible()
  await expect(page.getByText('No secrets yet').or(page.locator('.vault-row').first())).toBeVisible()
})
