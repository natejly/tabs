import { expect, test } from '../fixtures'

test('crew chat shows the first sender avatar outside Dev mode', async ({ page }) => {
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  await expect(page.getByText('Dev mode on')).toHaveCount(0)

  const box = page.locator('.composer textarea')
  await box.fill('hello crew')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-avatar > *').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.sender-run .byline')).toHaveCount(0)
})
