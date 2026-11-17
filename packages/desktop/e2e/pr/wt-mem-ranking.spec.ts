import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Context has a rerank switch that starts off @quarantine', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Context')
  const sw = page.getByRole('switch', { name: 'Rerank search results' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
})
