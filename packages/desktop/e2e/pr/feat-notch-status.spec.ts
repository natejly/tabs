import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Notch settings row describes the Bot and approval pill', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByText('Shows a pill in the menu bar during a call or a meeting, while a Bot works, and when approvals wait.')).toBeVisible()
})
