import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Notch settings row describes the crew in the notch', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance') // the Notch row sits on Appearance
  await expect(page.getByText('Little rowers on the built-in display\'s notch show who is working, who needs you and who just finished.')).toBeVisible()
})
