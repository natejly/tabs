import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('permission level is in Settings, not the composer', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.locator('.composer-meta').getByLabel('Permissions')).toHaveCount(0)
  await expect(page.locator('.composer-meta').getByRole('button', { name: 'Plan' })).toBeVisible()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(level.getByRole('radio')).toHaveText(['Ask first', 'Review, then act', 'Act on its own'])
})
