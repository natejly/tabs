import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Models shows the ChatGPT plan and the shared picker groups', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Models')
  const plan = page.getByRole('group', { name: 'ChatGPT plan' })
  await expect(plan).toBeVisible()
  await expect(plan.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeVisible()
  await expect(plan.getByRole('switch')).toHaveCount(0) // billing switches mean nothing until signed in
  await expect(page.getByRole('group', { name: 'OpenAI', exact: true })).toBeVisible()
  await openSettingsPage(page, 'Advanced') // the Background model is on Advanced
  const quick = page.getByRole('combobox', { name: 'Background model', exact: true }) // the quick-check picker became the Background model
  await expect(quick.locator('optgroup[label="API key (pay per use)"]')).toBeAttached()
  // The quick-check list (local Qwen3, OpenAI Decisions / Luna rows) went with the Quick checks switch: Background model takes every usable model, and local ones live under Engines.
})
