import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Models settings has provider keys; Engines has a models-on-this-Mac picker', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Models')
  await expect(page.getByRole('group', { name: 'Anthropic' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'OpenAI' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Fireworks' })).toBeVisible()
  await openSettingsPage(page, 'Engines & plugins') // the local backend moved to the Dev engines page
  const backend = page.getByLabel('Models on this Mac')
  await expect(backend).toBeVisible()
  await expect(backend.locator('option', { hasText: 'Ollama' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'LM Studio' })).toBeAttached()
  await expect(backend.locator('option', { hasText: 'Other server' })).toBeAttached()
})
