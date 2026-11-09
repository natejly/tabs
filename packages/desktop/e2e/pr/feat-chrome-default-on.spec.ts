import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Apps > Your Chrome: install steps point at the Allow tab', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  const conn = page.getByRole('region', { name: 'Chrome connection', exact: true })
  await expect(conn.getByText(/click Allow/)).toBeVisible()
})
