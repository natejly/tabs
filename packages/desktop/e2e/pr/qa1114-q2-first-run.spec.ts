import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test.use({ keys: false })

test('no-provider profile directs the owner to connect a model', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const settings = page.locator('.settings-page')
  await expect(settings.getByText('Nothing is connected yet')).toBeVisible()
  await expect(settings.getByRole('button', { name: 'Connect a model provider' }).first()).toBeVisible()
})
