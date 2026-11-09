import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Models shows the ChatGPT plan and the shared picker groups', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // the quick-check model is under More
  const plan = page.getByRole('group', { name: 'ChatGPT plan' })
  await expect(plan).toBeVisible()
  await expect(plan.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeVisible()
  const fallback = plan.getByRole('switch', { name: 'When my ChatGPT plan runs out, use my API key' })
  await expect(fallback).toHaveAttribute('aria-checked', 'true') // default flipped to on in 6e1b0fdb
  await expect(page.getByRole('group', { name: 'OpenAI (API key)' })).toBeVisible()
  const quick = page.getByLabel('Quick check model')
  await expect(quick.locator('optgroup[label="API key (pay per use)"]')).toBeAttached()
  await expect(quick.locator('optgroup[label="On this Mac (free)"]')).toBeAttached()
  await expect(quick.locator('option', { hasText: 'Local model (Qwen3 1.7B)' })).toBeAttached()
  // GPT-5 nano was replaced by GPT-6 Luna in the quick-check list (ff676354).
  await expect(quick.locator('option', { hasText: 'OpenAI Decisions (GPT-6 Luna)' })).toBeAttached()
  await expect(quick.locator('option', { hasText: 'GPT-6 Luna (Responses)' })).toBeAttached()
})
