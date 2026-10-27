import { test, expect } from '../fixtures'

test('Quick checks is on General, and its model picker stays in Dev mode', async ({ page, env }) => {
  // Local options are enabled only when a local runtime can run them (the bundled llama counts since #238), which depends on the machine.
  const rt = await (await fetch(`${env.url}/api/local-runtimes`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { active: string; runtimes: { id: string; installed: boolean; running: boolean; logprobs: boolean }[] }
  const localOk = rt.runtimes.some((x) => x.id === rt.active && x.logprobs && (x.running || (x.id === 'llama' && x.installed)))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Quick checks' })
  await expect(sw).toBeVisible()
  await expect(page.getByText('A cheaper model answers simple checks.')).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toHaveCount(0)
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  const picker = page.getByLabel('Quick check model')
  await expect(picker).toBeVisible()
  await expect(picker.locator('option', { hasText: 'Qwen3 1.7B' })).toBeEnabled({ enabled: localOk })
  await expect(picker.locator('option', { hasText: 'Gemma 3 1B' })).toBeEnabled({ enabled: localOk })
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
})
