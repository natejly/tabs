import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Privacy & Approvals > Vault renders its secrets list or empty state', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Privacy & Approvals') // the Vault view moved here from its Apps card
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
  await expect(page.getByRole('button', { name: /Add secret/ })).toBeVisible()
  await expect(page.getByText('No secrets yet').or(page.locator('.vault-row').first())).toBeVisible()
})
