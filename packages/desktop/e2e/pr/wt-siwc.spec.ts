import { test, expect } from '../fixtures'

test('Models shows the ChatGPT plan and the shared picker groups', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Tweaker mode' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  const plan = page.getByRole('group', { name: 'ChatGPT plan' })
  await expect(plan).toBeVisible()
  await expect(plan.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeVisible()
  const fallback = plan.getByRole('switch', { name: 'When my ChatGPT plan runs out, use my API key' })
  await expect(fallback).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByRole('group', { name: 'OpenAI (API key)' })).toBeVisible()
  await page.getByRole('tab', { name: 'General' }).click()
  const quick = page.getByLabel('Quick check model')
  await expect(quick.locator('optgroup[label="API key (pay per use)"]')).toBeAttached()
  await expect(quick.locator('optgroup[label="On this Mac (free)"]')).toBeAttached()
  await expect(quick.locator('option', { hasText: 'Local model (Qwen3 1.7B)' })).toBeAttached()
  await expect(quick.locator('option', { hasText: 'GPT-5 nano' })).toBeAttached()
})
