import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The Claude model list is discovered, not hard-coded: the picker shows what /api/providers lists (Opus 5.6 here), and
// "Custom model id…" stores a newer claude-* id the list has not caught up with. The server side is unit-tested
// (providers/claudeModels.test.ts, chatprefs.test.ts, claude-plan/modelargs.test.ts).
const headers = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const settings = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/settings`, { headers: headers(env) })).json()) as { model: string }
const row = (page: Page, id: string) => page.locator(`.settings-page [data-setting="${id}"]`)
const CLAUDE = { id: 'claude-cli', name: 'Claude plan', connected: true, source: null, models: [
  { id: 'claude-cli:claude-opus-5-6', label: 'Claude Opus 5.6', pays: 'plan', group: 'latest' },
  { id: 'claude-cli:claude-opus-5-5', label: 'Claude Opus 5.5', pays: 'plan', group: 'older' },
] }

test('Opus 5.6 is offered from the discovered list, and a custom Claude id can be typed and saved', async ({ page, env }) => {
  const before = (await settings(env)).model
  await stubApi(page, /^\/api\/providers$/, () => ({ json: [CLAUDE] }))
  await page.reload(); await page.locator('.rail').waitFor()
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    const main = row(page, 'models.default').getByRole('combobox')
    await expect(main.locator('option', { hasText: 'Claude Opus 5.6' })).toHaveCount(1)
    await main.selectOption('claude-cli:claude-opus-5-6')
    await expect.poll(async () => (await settings(env)).model).toBe('claude-cli:claude-opus-5-6')

    await main.selectOption({ label: 'Custom model id…' })
    const field = row(page, 'models.default').getByRole('textbox', { name: 'Custom model id' })
    await field.fill('opus 5.9')
    await row(page, 'models.default').getByRole('button', { name: 'Use' }).click()
    await expect(row(page, 'models.default').getByRole('alert')).toBeVisible() // not an id: explained, nothing saved
    await field.fill('claude-opus-5-9')
    await field.press('Enter')
    await expect.poll(async () => (await settings(env)).model).toBe('claude-cli:claude-opus-5-9')
    await expect(main).toHaveValue('claude-cli:claude-opus-5-9')
    await expect(main.locator('option:checked')).toHaveText('Claude Opus 5.9 (custom)')
  } finally {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: headers(env), body: JSON.stringify({ model: before }) })
  }
})
