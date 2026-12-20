import { expect, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// "Done" must hide ~4s after the plan finishes even when the card is updated again inside that window (a cancelled step changes the count).
const STEPS = ['Find venues', 'Request quotes', 'Email the venue', 'Summarise']
const plan = (s: string[]) => ({ todos: STEPS.map((content, i) => ({ id: `h${i + 1}`, content, status: s[i] ?? 'pending' })) })
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'harden-dock': { match: 'harden dock', tool: '', input: {}, steps: [
    { tool: 'todo_write', holdMs: 3000, input: plan(['in_progress']) },
    { tool: 'todo_write', holdMs: 1500, input: plan(['completed', 'completed', 'completed', 'completed']) },
    { tool: 'todo_write', holdMs: 12_000, input: plan(['completed', 'completed', 'cancelled', 'completed']) }, // the count changes inside the Done window
  ] } }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('Done hides on time when the plan card changes again inside the window', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) {
    await box.fill('harden dock'); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'harden dock' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  const dock = page.locator('.sp-dock')
  await expect(dock).toHaveAttribute('data-state', 'done', { timeout: 25_000 })
  await expect(dock).toHaveCount(0, { timeout: 9000 })
})
