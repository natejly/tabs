import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// PLANDRIFT_SHOTS=<dir> saves screenshots (named by theme). Temp data dir and fake provider come from the fixtures; never the owner's data.
const SHOTS = process.env.PLANDRIFT_SHOTS
const plan = (s: string[]) => ({ todos: [
  { id: 'a', content: 'Find problem set 5 and retrieve the course notes', status: s[0], ...(s[0] === 'completed' ? { result: 'Assignment 5 is on pages 366-367' } : {}) },
  { id: 'b', content: 'Derive and verify solutions against course material', status: s[1] },
  { id: 'c', content: 'Save the solutions and address Library deletion', status: s[2] },
] })
// The Bot writes the plan, keeps working while the owner steers it (the hold), then moves the plan on with the owner's correction.
const ENTRIES = { 'plan-drift': { match: 'plan drift demo', tool: '', input: {}, steps: [
  { tool: 'todo_write', input: plan(['in_progress', 'pending', 'pending']) },
  { tool: 'todo_write', holdMs: 9000, input: plan(['completed', 'in_progress', 'pending']) },
  { tool: 'todo_write', holdMs: 3000, input: plan(['completed', 'completed', 'completed']) },
] } }
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const dock = (page: Page) => page.locator('.sp-dock')
const bar = (page: Page) => dock(page).locator('.sp-bar')
const shot = async (page: Page, theme: string, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` }) } }

test('a steered run: the dock count follows the plan, one plan card, and a running step is never "Not finished"', async ({ page, theme }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 07'); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) { // a message typed right after switching Bots can be dropped by the composer's draft reset: resend until it shows
    await box.fill('plan drift demo'); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'plan drift demo' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  await expect(bar(page)).toContainText('0 of 3')
  await expect(dock(page).locator('[data-status="stopped"]')).toHaveCount(0)
  await shot(page, theme, 'plan-drift-start')
  // the owner steers while the Bot is mid-run
  await box.fill('the problem set is in the pdf link I sent you'); await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'the problem set is in the pdf link' }).first()).toBeVisible({ timeout: 10_000 })
  await expect(bar(page)).toContainText(/[123] of 3/, { timeout: 20_000 }) // the steer cuts the Bot's wait short, so the count may skip ahead
  await shot(page, theme, 'plan-drift-steered')
  await expect(dock(page)).toHaveAttribute('data-state', 'done', { timeout: 25_000 })
  await expect(bar(page)).toContainText('3 of 3')
  await expect(page.locator('.sp-record')).toHaveCount(1, { timeout: 15_000 }) // the steer did not add a second plan card
  await expect(page.locator('.sp-record')).toContainText('3 of 3 done')
})
