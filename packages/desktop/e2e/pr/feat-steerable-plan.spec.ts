import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// STEERPLAN_SHOTS=<dir> saves screenshots (named by theme). Temp data dir and fake provider come from the fixtures; never the owner's data.
const SHOTS = process.env.STEERPLAN_SHOTS
const plan = (s: string[], extra: Record<string, unknown> = {}) => ({ todos: [
  { id: 's1', content: 'Find venues near the office', status: s[0], ...(s[0] === 'completed' ? { result: '5 venues found' } : {}) },
  { id: 's2', content: 'Request quotes from the top three', status: s[1] },
  { id: 's3', content: 'Email the venue to hold Friday', status: s[2] },
  { id: 's4', content: 'Summarise the options', status: s[3] },
  { id: 's5', content: 'Post the summary to the team', status: s[4] ?? 'pending' },
], ...extra })
const ENTRIES = {
  // Round 0 writes the plan; round 1 waits 9 s (the owner steers meanwhile), then updates it; the Pause lands at the boundary after round 1.
  'steer-plan': { match: 'steer plan demo', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: plan(['in_progress', 'pending', 'pending', 'pending']) },
    { tool: 'todo_write', holdMs: 9000, input: plan(['completed', 'in_progress', 'pending', 'pending']) },
    { tool: 'todo_write', holdMs: 6000, input: plan(['completed', 'completed', 'cancelled', 'completed', 'completed']) },
  ] },
  // A run that ends with step 2 failed (and 3 behind it): the card stays with Retry. The script entries below answer what the owner then triggers.
  'steer-fail': { match: 'steer fail demo', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: plan(['completed', 'failed', 'failed', 'failed', 'failed']) },
  ] },
  'steer-retry': { match: 'Retry step 2', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: plan(['completed', 'completed', 'completed', 'completed', 'completed']) },
  ] },
  'steer-replan': { match: 'Replan', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: { todos: [
      { id: 's2', content: 'Call the venue instead', status: 'pending' },
      { id: 's6', content: 'Book the backup room', status: 'pending' },
    ] } },
  ] },
  // A step that needs the owner: a destructive shell call raises an approval card.
  'steer-need': { match: 'steer need demo', tool: '', input: {}, steps: [
    { tool: 'todo_write', input: plan(['completed', 'in_progress', 'pending', 'pending']) },
    { tool: 'box_shell', input: { command: 'rm -rf /tmp/steerplan-demo' } },
  ] },
}
let before = ''
let nextBot = 12
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const bot = () => `Bot ${String(nextBot++ % 24 + 1).padStart(2, '0')}`
async function ask(page: Page, text: string, name = bot()) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  // a message typed in the first moments after switching Bots can be dropped by the composer's draft reset: resend until it shows
  for (let i = 0; i < 4; i++) {
    await box.fill(text); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: text }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
}
const dock = (page: Page) => page.locator('.sp-dock')
const bar = (page: Page) => dock(page).locator('.sp-bar')
const row = (page: Page, id: string) => dock(page).locator(`[data-step="${id}"]`)
const expand = async (page: Page) => { if ((await bar(page).getAttribute('aria-expanded')) !== 'true') await bar(page).click() }
const shot = async (page: Page, theme: string, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` }) } }

// The Bot's list is read-only for the owner (the steer controls are gone from the UI; the server APIs stay): these cases keep the state coverage.
test('plan dock: steps with their states, updating live as the Bot completes and cancels steps, then Done and gone', async ({ page, theme }) => {
  await ask(page, 'steer plan demo')
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  await expect(bar(page)).toContainText('Find venues near the office')
  await expect(bar(page)).toContainText('0 of 5')
  await expand(page)
  await expect(dock(page).locator('.sp-row')).toHaveCount(5)
  await expect(row(page, 's1')).toHaveAttribute('data-status', 'running')
  await expect(row(page, 's2')).toHaveAttribute('data-status', 'next')
  const b = await row(page, 's1').locator('.sp-ico.run').boundingBox() // a 16px spinner in a 16x28 slot
  expect(b && b.width === 16 && b.height === 28).toBe(true)
  // no owner controls on the list
  await expect(dock(page).getByRole('button', { name: /Edit step|Skip step|Add a step|Plan options|Restore|Retry/ })).toHaveCount(0)
  await shot(page, theme, 'dock-running')
  // the Bot's own update (9 s hold): step 1 done, step 2 running
  await expect(row(page, 's1')).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  await expect(row(page, 's2')).toHaveAttribute('data-status', 'running')
  // the last write cancels step 3 and finishes the rest: the dock says Done, then leaves
  await expect(dock(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  await expect(bar(page)).toContainText('Done')
  await expect(bar(page)).toContainText('4 of 4') // the cancelled step is not counted
  await expect(dock(page)).toHaveCount(0, { timeout: 15_000 })
  // the card stays in the transcript as one line, expandable, with the cancelled step struck through
  const rec = page.locator('.sp-record')
  await expect(rec).toHaveCount(1, { timeout: 15_000 })
  await expect(rec).toContainText('4 of 4 done')
  await rec.locator('summary').click()
  await expect(rec.locator('[data-step="s3"]')).toHaveAttribute('data-status', 'skipped')
  expect(await rec.locator('[data-step="s3"] .sp-text').evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('line-through')
})

test('plan dock: a step waiting on an approval says Needs you and the dock collapses for the real card', async ({ page, theme }) => {
  await ask(page, 'steer need demo')
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  await expect(dock(page)).toHaveAttribute('data-state', 'needs', { timeout: 20_000 })
  await expect(bar(page)).toHaveAttribute('aria-expanded', 'false') // an approval card takes priority: collapsed when it arrives
  await expand(page) // and the owner can still look at the plan
  await expect(dock(page).locator('.sp-row').first()).toBeVisible()
  await bar(page).click()
  await expect(bar(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator(`${SHOWN_CHAT} .transcript`).getByRole('button', { name: 'Not now' })).toBeVisible()
  await shot(page, theme, 'dock-needs-you')
  await page.locator(`${SHOWN_CHAT} .transcript`).getByRole('button', { name: 'Not now' }).click()
})

test('plan dock: Stop takes the running step off the spinner: Stopped, Not finished', async ({ page, theme }) => {
  await ask(page, 'steer plan demo')
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  const box = page.getByRole('textbox', { name: 'Message' }) // Stop is a typed stop-intent while a turn is busy (no button)
  await box.fill('stop'); await box.press('Enter')
  await expect(dock(page)).toHaveAttribute('data-state', 'stopped', { timeout: 15_000 })
  await expect(bar(page)).toContainText(/^Stopped\s*\d of 5$/)
  await expand(page)
  await expect(dock(page).locator('.sp-ico.run')).toHaveCount(0)
  await expect(dock(page).locator('[data-status="running"]')).toHaveCount(0)
  await expect(dock(page).locator('[data-status="stopped"]')).toContainText('Not finished')
  await shot(page, theme, 'dock-stopped')
})

test('plan dock: a failed step shows as failed, with no Retry (the list is read-only)', async ({ page }) => {
  await ask(page, 'steer fail demo')
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  await expand(page)
  await expect(row(page, 's2')).toHaveAttribute('data-status', 'failed')
  await expect(dock(page).getByRole('button', { name: /Retry/ })).toHaveCount(0)
})

// A solo pane: Bot bubbles sit flush left inside the transcript, with no character, and the column is capped and centered.
test('reply bubble sits inside the pane, no avatar, column capped at 1040', async ({ page, env }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(readFileSync(env.fakeScript, 'utf8')), 'ava-hi': { match: 'ava hi', tool: 'none', input: {}, reply: 'Hello there.' } }))
  await ask(page, 'ava hi')
  const bub = page.locator(`${SHOWN_CHAT} .transcript.bubbles .bub-agent .assistant`).first()
  await expect(bub).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500) // the enter animation
  await expect(page.locator('.turn-ava')).toHaveCount(0)
  const a = (await bub.boundingBox())!, t = (await page.locator(`${SHOWN_CHAT} .transcript`).first().boundingBox())!, c = (await page.locator(`${SHOWN_CHAT} .transcript-col`).first().boundingBox())!
  expect(a.x).toBeGreaterThanOrEqual(t.x)
  expect(a.x + a.width).toBeLessThanOrEqual(t.x + t.width)
  expect(c.width).toBeLessThanOrEqual(1040)
})
