import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Quick checks are on Models; its model picker needs Dev mode', async ({ page, env }) => {
  // Local options are enabled only when a local runtime can run them (the bundled llama counts since #238), which depends on the machine.
  const rt = await (await fetch(`${env.url}/api/local-runtimes`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { active: string; runtimes: { id: string; installed: boolean; running: boolean; logprobs: boolean }[] }
  const localOk = rt.runtimes.some((x) => x.id === rt.active && x.logprobs && (x.running || (x.id === 'llama' && x.installed)))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // Quick checks sit under More
  const sw = page.getByRole('switch', { name: 'Quick checks' })
  await expect(sw).toBeVisible()
  await expect(page.getByText('Lets a small, cheap model answer simple yes or no questions.')).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  const picker = page.getByLabel('Quick check model')
  await expect(picker).toBeVisible()
  await expect(picker.locator('option', { hasText: 'Qwen3 1.7B' })).toBeEnabled({ enabled: localOk })
  await expect(picker.locator('option', { hasText: 'Gemma 3 1B' })).toBeEnabled({ enabled: localOk })
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
})
