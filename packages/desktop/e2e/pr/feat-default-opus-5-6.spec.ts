import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

/** A fresh install runs on Opus 5.6 (the move from a stored Opus 5.5, and the fallback for an older Claude Code, are server tests: dataupgrade, onboarding/models). */
test('a fresh install has Claude Opus 5.6 as its main model', async ({ page, env }) => {
  const s = await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { model: string }
  expect(s.model).toBe('claude-cli:claude-opus-5-6')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const row = page.locator('.set-row').filter({ has: page.locator('.set-row-label', { hasText: /^Main model$/ }) })
  await expect(row).toContainText('Claude Opus 5.6')
  mkdirSync(shotPath('default-opus-5-6'), { recursive: true })
  await page.screenshot({ path: shotPath('default-opus-5-6', 'models.png') })
})
