import { join } from 'node:path'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotsDir } from '../shots'

/** Settings > Models: the Model list row says where the Claude models come from, and Refresh models asks Claude Code again. The server's part is claude-plan/models.test.ts; a harness server never runs a claude CLI, so its answers are stubbed at the API edge. */
const SHOTS = shotsDir('feat-model-list-gaps')
const T0 = new Date(2026, 11, 27, 9, 5).getTime(), T1 = new Date(2026, 11, 27, 15, 4).getTime()
const row = (v: string, label: string, group: 'latest' | 'older') => ({ id: `claude-cli:claude-${v}`, label: `Claude ${label}`, group, pays: 'plan' })
const OLD = [row('opus-5-6', 'Opus 5.6', 'latest'), row('opus-5-5', 'Opus 5.5', 'older')]
const NEW = [row('opus-5-7', 'Opus 5.7', 'latest'), row('opus-5-6', 'Opus 5.6', 'older'), row('opus-5-5', 'Opus 5.5', 'older')]

test('Refresh models: a model Claude Code just learned shows in the Main model list; no answer keeps the list and says so', async ({ page }) => {
  const plan = (modelList?: Record<string, unknown>) => ({ json: { state: 'signed_in', plan: 'max', enabled: true, prewarm: false, ...(modelList ? { modelList } : {}) } })
  let models = OLD
  let list: Record<string, unknown> | undefined = { listed: 1, builtIn: 1, at: T0 }
  const answers = [() => { models = NEW; list = { listed: 3, builtIn: 0, at: T1 } }, () => { list = { ...list, failed: true } }]
  const asked: string[] = []
  await stubApi(page, /^\/api\/claude-plan\/status$/, () => plan(list))
  await stubApi(page, /^\/api\/claude-plan\/models\/refresh$/, ({ method }) => { asked.push(method); answers.shift()?.(); return plan(list) })
  await stubApi(page, /^\/api\/providers$/, () => ({ json: [{ id: 'claude-cli', name: 'Claude plan', connected: true, source: null, models }] }))
  await page.reload(); await page.locator('.rail').waitFor()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const card = page.getByRole('group', { name: 'Claude plan' })
  const line = card.locator('.set-row').filter({ hasText: 'Model list' })
  await expect(line).toContainText(/1 from Claude Code and 1 built in, updated Dec 27, 0?9:05/)
  const offered = () => page.getByRole('combobox', { name: 'Main model', exact: true }).first().locator('option').allInnerTexts()
  await expect.poll(async () => (await offered()).some((o) => o.includes('Opus 5.7'))).toBe(false)
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(SHOTS, 'before.png') })

  await line.getByRole('button', { name: 'Refresh models' }).click()
  await expect(line).toContainText(/3 from Claude Code, updated Dec 27, (0?3|15):04/)
  await expect.poll(async () => (await offered()).some((o) => o.includes('Opus 5.7'))).toBe(true)
  await page.screenshot({ path: join(SHOTS, 'refreshed.png') })

  await line.getByRole('button', { name: 'Refresh models' }).click()
  await expect(line).toContainText(/Claude Code did not answer, so this is its list from Dec 27, (0?3|15):04/)
  expect((await offered()).some((o) => o.includes('Opus 5.7'))).toBe(true)
  await page.screenshot({ path: join(SHOTS, 'no-answer.png') })
  expect(asked).toEqual(['POST', 'POST'])

  // A server that does not report the list (the plan is off, or an older server) has no row.
  list = undefined
  await page.reload(); await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await expect(card.getByText('Max plan')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Refresh models' })).toHaveCount(0)
})
