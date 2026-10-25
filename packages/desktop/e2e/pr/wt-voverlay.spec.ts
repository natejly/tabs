import { test, expect } from '../fixtures'

// t313: hands-free is always listening; the Hands-free switch and the second speech model are gone from Settings.
test('hands-free is how the mic listens, not a second speech model', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  await expect(page.getByRole('switch', { name: 'Hands-free' })).toHaveCount(0)
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
})
