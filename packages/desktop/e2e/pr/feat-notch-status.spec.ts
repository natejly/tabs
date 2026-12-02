import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Menu bar pill settings row says who is working and who needs you', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance') // the menu bar pill row sits in General
  await expect(page.getByText('A small pill at the top of your screen shows who is working and who needs you.')).toBeVisible()
})
