import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Models settings has provider keys and a models-on-this-Mac picker', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // the local backend and quick-check model sit under More
  await expect(page.getByRole('group', { name: 'Anthropic' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'OpenAI' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Fireworks' })).toBeVisible()
  const backend = page.getByLabel('Models on this Mac')
  await expect(backend).toBeVisible()
  await expect(backend.locator('option', { hasText: 'Ollama' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'LM Studio' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'Other server' })).toBeAttached()
  await expect(page.getByLabel('Quick check model').locator('option', { hasText: 'Local model (Qwen3 1.7B)' })).toBeAttached()
})
