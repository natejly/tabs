import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Read-only: nothing is switched on or saved, and no Google account exists in the test server, so nothing reaches Drive.
test('Settings > Connections > Library backup asks for a Google account first, and for nothing else', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  const sec = page.getByRole('region', { name: 'Library backup', exact: true })
  await sec.scrollIntoViewIfNeeded()
  await expect(sec).toBeVisible()
  await expect(sec.getByText('Google account', { exact: true })).toBeVisible()
  await expect(sec.getByRole('button')).toHaveText(['Connect account'])
  await expect(sec.getByRole('switch')).toHaveCount(0)
})
