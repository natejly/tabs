import { expect, test } from '../fixtures'

test('Bot browser tabs and hover previews name the Bot and its separate logins', async ({ page }) => {
  await page.keyboard.press('Meta+t')
  await page.getByRole('option', { name: /^Bot browser/ }).click()

  const tab = page.getByRole('tab', { name: /Boathouse’s browser · its own logins/ })
  await expect(tab).toBeVisible()
  await tab.hover()
  await expect(page.locator('.bp-card')).toContainText('Boathouse’s browser · its own logins')
})
