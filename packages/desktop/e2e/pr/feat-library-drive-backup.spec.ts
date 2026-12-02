import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Read-only: nothing is switched on or saved, and no Google account exists in the test server, so nothing reaches Drive.
test('Settings > Apps > Library backup shows the owner switch off, the account picker and an empty status', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Library backup/ }).first().click()
  const sec = page.getByRole('region', { name: 'Library backup', exact: true })
  await expect(sec).toBeVisible()
  await expect(sec.getByRole('switch', { name: 'Back up Library to Google Drive' })).not.toBeChecked()
  await expect(sec.getByText('Connect a Google account in Settings › Apps › Google first.')).toBeVisible()
  await expect(sec.getByRole('checkbox', { name: 'All Bots' })).toBeChecked()
  await expect(sec.getByRole('radiogroup', { name: 'Back up automatically' })).toBeVisible()
  await expect(sec.getByRole('button', { name: 'Back up now' })).toBeDisabled()
  await expect(sec.getByText('Never')).toBeVisible()
})
