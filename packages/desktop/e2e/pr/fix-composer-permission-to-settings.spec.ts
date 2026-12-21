import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('the composer shows the mode chip; the default level is in Settings', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByLabel('Permissions')).toHaveCount(0) // no select, one chip
  await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Mode:/ })).toBeVisible()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(level.getByRole('radio')).toHaveText(['Ask first', 'Auto (review, then act)', 'Act on its own'])
})
