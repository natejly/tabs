import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Main model and Background model both live on the Models page; Advanced keeps only Thinking effort. */
const headers = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const settings = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/settings`, { headers: headers(env) })).json()) as { model: string; reviewerModel: string }
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/settings-models'

const row = (page: Page, id: string) => page.locator(`.settings-page [data-setting="${id}"]`)

test('both model pickers are on Models and persist; a Bot without its own model follows Main', async ({ page, env }, info) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await expect(row(page, 'models.default')).toBeVisible()
  await expect(row(page, 'models.reviewer')).toBeVisible()
  await expect(row(page, 'models.default')).toContainText("doesn't have its own model")
  await expect(row(page, 'models.reviewer')).toContainText('Automatic (matches your provider)')
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `models-${info.project.name}.png`) })

  const main = row(page, 'models.default').getByRole('combobox')
  const bg = row(page, 'models.reviewer').getByRole('combobox')
  await main.selectOption('anthropic:fake-model-03')
  await bg.selectOption('anthropic:fake-model-05')
  await expect.poll(async () => (await settings(env)).model).toBe('anthropic:fake-model-03')
  await expect.poll(async () => (await settings(env)).reviewerModel).toBe('anthropic:fake-model-05')
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await expect(row(page, 'models.default').getByRole('combobox')).toHaveValue('anthropic:fake-model-03')
  await expect(row(page, 'models.reviewer').getByRole('combobox')).toHaveValue('anthropic:fake-model-05')

  // a Bot with no model of its own follows the new Main model (server: settings.modelFor)
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: headers(env) })).json()) as { kind: string; model?: string }[]
  expect(bots.find((a) => a.kind === 'bot')?.model ?? '').toBe('')

  // Advanced no longer carries the Background model
  await openSettingsPage(page, 'Advanced')
  await expect(page.locator('.settings-page [data-setting="models.effort"]')).toBeVisible()
  await expect(row(page, 'models.reviewer')).toHaveCount(0)
})

test('search "background model" lands on Models', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Search settings' }).fill('background model')
  const first = page.getByRole('listbox', { name: 'Settings results' }).getByRole('option').first()
  await expect(first).toContainText('Models')
  await first.click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Models', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'models.reviewer')).toHaveClass(/set-hit/)
})
