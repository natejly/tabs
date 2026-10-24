import { test, expect } from '../fixtures'

test('Quick checks is a Tweaker setting, and local models are unavailable', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toHaveCount(0)
  await page.getByRole('switch', { name: 'Tweaker mode' }).click()
  const sw = page.getByRole('switch', { name: 'Quick checks' })
  await expect(sw).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('Uses a fast, low-cost helper for simple yes-or-no decisions. Anything risky still asks you.')).toBeVisible()
  const picker = page.getByLabel('Quick check model')
  await expect(picker.locator('option', { hasText: 'Qwen3 1.7B' })).toBeDisabled()
  await expect(picker.locator('option', { hasText: 'Gemma 3 1B' })).toBeDisabled()
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
})
