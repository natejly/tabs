import { expect, test } from '../fixtures'

test('Bot Browser tab keeps the owner label while its page title is unavailable', async ({ page }) => {
  await page.keyboard.press('Meta+t')
  await page.getByRole('option', { name: /^Bot browser/ }).click()

  await expect(page.getByRole('tab', { name: /Boathouse’s browser · its own logins/ })).toBeVisible()
})
