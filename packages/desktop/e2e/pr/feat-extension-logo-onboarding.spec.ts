import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

test('Apps > Your Chrome: shows connection status and the extension install steps until connected', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page) // the built-in feature cards are Dev mode, on Engines & Macs
  await openSettingsPage(page, 'Engines & Macs')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your Chrome' })).toBeVisible()

  const conn = page.getByRole('region', { name: 'Chrome connection', exact: true })
  await expect(conn.getByRole('status').first()).toContainText('Not connected') // no extension in the test app
  await expect(conn.getByText('Install or connect the extension')).toBeVisible()
  await expect(conn.getByText('Let Boathouse use Chrome')).toBeVisible()
  await expect(conn.getByRole('button', { name: 'Copy chrome://extensions' })).toBeVisible()
  await expect(conn.getByRole('button', { name: 'Show extension folder' })).toBeVisible()
})
