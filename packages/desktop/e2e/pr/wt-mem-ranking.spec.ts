import { test, expect } from '../fixtures'

test('Context has a rerank switch that starts off', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Context', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Rerank search results' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
})
