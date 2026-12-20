import { expect, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// Stop on a running plan: the dock reads "Stopped" with N of M (no pinned Ready card, nothing spinning).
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

test('a stopped plan docks one Stopped line, not a pinned Ready card', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Stop Plan Bot'); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) {
    await box.fill('stop plan demo'); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'stop plan demo' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  await expect(page.locator('.sp-dock')).toBeVisible({ timeout: 20_000 })
  await box.fill('stop'); await box.press('Enter')
  const dock = page.locator('.sp-dock')
  await expect(dock).toHaveAttribute('data-state', 'stopped', { timeout: 15_000 })
  await expect(dock.locator('.sp-bar')).toContainText('1 of 3')
  await dock.locator('.sp-bar').click()
  await expect(dock.locator('.sp-ico.run')).toHaveCount(0)
})
