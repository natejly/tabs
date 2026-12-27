import { join } from 'node:path'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotsDir } from '../shots'

/** Settings > Models: while Claude Code is too old to know the default model, one line under Main model names the one Bots run. The server's part is claude-plan/models.test.ts; a harness server never runs a claude CLI, so its answers are stubbed at the API edge. */
const SHOTS = shotsDir('fix-overnight-follow-ups')
const row = (v: string, label: string, group: 'latest' | 'older') => ({ id: `claude-cli:claude-${v}`, label: `Claude ${label}`, group, pays: 'plan' })
const MODELS = [row('opus-5-6', 'Opus 5.6', 'latest'), row('sonnet-5-6', 'Sonnet 5.6', 'latest'), row('opus-5-5', 'Opus 5.5', 'older')]

test('an older Claude Code: a line under Main model says which model Bots run, only while the default is the main model and until Claude Code is updated', async ({ page }) => {
  let modelList: Record<string, unknown> = { listed: 1, builtIn: 2, at: new Date(2026, 11, 27, 9, 5).getTime(), defaultRuns: 'Claude Opus 5.5' }
  const plan = () => ({ json: { state: 'signed_in', plan: 'max', enabled: true, prewarm: false, modelList } })
  await stubApi(page, /^\/api\/claude-plan\/status$/, plan)
  await stubApi(page, /^\/api\/claude-plan\/models\/refresh$/, () => { modelList = { ...modelList, listed: 2, builtIn: 1, defaultRuns: undefined }; return plan() })
  await stubApi(page, /^\/api\/providers$/, () => ({ json: [{ id: 'claude-cli', name: 'Claude plan', connected: true, source: null, models: MODELS }] }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')

  const main = page.getByRole('combobox', { name: 'Main model', exact: true }).first()
  const note = page.getByText('Bots run Claude Opus 5.5 until you update Claude Code.')
  await expect(main).toHaveValue('claude-cli:claude-opus-5-6')
  await expect(note).toBeVisible()
  await note.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(SHOTS, 'older-claude-code.png') })
  const [a, b] = [await page.locator('[data-setting="models.default"]').boundingBox(), await note.boundingBox()]
  expect(b!.y - (a!.y + a!.height), 'right under its row').toBeLessThan(24)
  expect(b!.y).toBeGreaterThan(a!.y)

  // Another model runs as picked, so there is nothing to say; picking the default again brings the line back.
  await main.selectOption('claude-cli:claude-sonnet-5-6')
  await expect(note).toHaveCount(0)
  await main.selectOption('claude-cli:claude-opus-5-6')
  await expect(note).toBeVisible()

  // Claude Code was updated: Refresh models is enough.
  await page.getByRole('group', { name: 'Claude plan' }).getByRole('button', { name: 'Refresh models' }).click()
  await expect(note).toHaveCount(0)
  await page.screenshot({ path: join(SHOTS, 'updated.png') })
})
