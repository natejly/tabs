import { test, expect } from '../fixtures'

test('Quick checks is on General, and its model picker stays in Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Quick checks' })
  await expect(sw).toBeVisible()
  await expect(page.getByText('Uses a cheaper model for simple checks, and still asks before anything risky.')).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toHaveCount(0)
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  const picker = page.getByLabel('Quick check model')
  await expect(picker).toBeVisible()
  await expect(picker.locator('option', { hasText: 'Qwen3 1.7B' })).toBeDisabled()
  await expect(picker.locator('option', { hasText: 'Gemma 3 1B' })).toBeDisabled()
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
})
