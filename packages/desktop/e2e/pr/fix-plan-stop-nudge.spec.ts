import { expect, test } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// Stop on a running plan: the card collapses to one "Stopped · N of M done" line (no pinned Ready card).
const todos = (s: string[]) => ({ todos: s.map((st, i) => ({ id: `s${i + 1}`, content: `Stop demo step ${i + 1}`, status: st })) })
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'stop-plan': { match: 'stop plan demo', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: todos(['completed', 'in_progress', 'pending']) },
    { tool: 'todo_write', holdMs: 15000, input: todos(['completed', 'completed', 'pending']) },
  ] }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('a stopped plan shows one line, not a pinned Ready card', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Stop Plan Bot'); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) {
    await box.fill('stop plan demo'); await box.press('Enter')
    if (await page.locator('.bubble.user', { hasText: 'stop plan demo' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  await expect(page.locator('.steer-plan')).toBeVisible({ timeout: 20_000 })
  await box.fill('stop'); await box.press('Enter')
  const line = page.locator('.sp-stopped')
  await expect(line).toHaveText('Stopped · 1 of 3 done', { timeout: 15_000 })
  await expect(page.locator('.steer-plan')).toHaveCount(0)
})
