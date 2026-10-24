import { test, expect } from '../fixtures'

test('Models settings has provider keys and a local backend picker', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Tweaker mode' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(page.getByRole('group', { name: 'Anthropic' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'OpenAI' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Fireworks' })).toBeVisible()
  const backend = page.getByLabel('Local backend')
  await expect(backend).toBeVisible()
  await expect(backend.locator('option', { hasText: 'Ollama' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'LM Studio' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'Other server' })).toBeAttached()
  await page.getByRole('tab', { name: 'General' }).click()
  await expect(page.getByLabel('Quick check model').locator('option', { hasText: 'Local model (Qwen3 1.7B)' })).toBeAttached()
})
