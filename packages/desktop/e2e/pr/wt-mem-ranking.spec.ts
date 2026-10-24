import { test, expect } from '../fixtures'

test('Context has a rerank switch that starts off', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Tweaker mode' }).click()
  await page.getByRole('tab', { name: 'Context' }).click()
  const sw = page.getByRole('switch', { name: 'Rerank search results' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
})
