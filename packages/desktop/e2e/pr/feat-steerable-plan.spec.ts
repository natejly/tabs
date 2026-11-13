import { expect, test } from '../fixtures'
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
    { tool: 'todo_write', input: plan(['completed', 'completed', 'cancelled', 'completed', 'completed']) },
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
async function ask(page: Page, text: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(bot()); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
const card = (page: Page) => page.locator('.steer-plan')
const row = (page: Page, id: string) => card(page).locator(`[data-step="${id}"]`)
const shot = async (page: Page, theme: string, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); const v = page.viewportSize(); await page.screenshot({ path: `${SHOTS}/${name}-${v ? `${v.width}x${v.height}-` : ''}${theme}.png` }) } }

test('plan card: steps with their states, skip and restore, inline edit, Pause at the boundary, Resume', async ({ page, theme }) => {
  await ask(page, 'steer plan demo')
  await expect(card(page)).toBeVisible({ timeout: 20_000 })

  await test.step('numbered steps; a running step carries the Bot character, the rest are Next', async () => {
    await expect(card(page).locator('.sp-row')).toHaveCount(5)
    await expect(row(page, 's1')).toHaveAttribute('data-status', 'running')
    await expect(row(page, 's1').locator('.crewmate')).toHaveCount(1)
    const b = await row(page, 's1').locator('.crewmate').boundingBox()
    expect(b && b.width >= 18 && b.width <= 24).toBe(true)
    await expect(row(page, 's2')).toHaveAttribute('data-status', 'next')
    await expect(card(page).locator('.sp-prog')).toHaveText('0 of 5 done')
    await expect(card(page).locator('.sp-chip')).toContainText('Working')
    // not-started steps can be changed; a running one cannot
    await row(page, 's3').hover()
    await expect(row(page, 's3').getByRole('button', { name: 'Edit step 3' })).toBeVisible()
    await expect(row(page, 's1').getByRole('button', { name: /Edit step 1|Skip step 1/ })).toHaveCount(0)
  })

  await test.step('skip a step, then restore it', async () => {
    await row(page, 's3').hover()
    await row(page, 's3').getByRole('button', { name: 'Skip step 3' }).click()
    await expect(row(page, 's3')).toHaveAttribute('data-status', 'skipped')
    await expect(row(page, 's3')).toContainText('Skipped by you')
    await row(page, 's3').getByRole('button', { name: 'Restore' }).click()
    await expect(row(page, 's3')).toHaveAttribute('data-status', 'next')
  })

  await test.step('edit a step inline: Enter saves, the text and an edited tag show', async () => {
    await row(page, 's4').hover()
    await row(page, 's4').getByRole('button', { name: 'Edit step 4' }).click()
    const input = row(page, 's4').getByRole('textbox', { name: 'Step text' })
    await input.fill('Summarise the three cheapest options')
    await input.press('Enter')
    await expect(row(page, 's4')).toContainText('Summarise the three cheapest options')
    await expect(row(page, 's4').locator('.sp-tag')).toHaveText('edited')
    // Escape drops a draft
    await row(page, 's5').hover()
    await row(page, 's5').getByRole('button', { name: 'Edit step 5' }).click()
    await row(page, 's5').getByRole('textbox', { name: 'Step text' }).fill('nope')
    await row(page, 's5').getByRole('textbox', { name: 'Step text' }).press('Escape')
    await expect(row(page, 's5')).toContainText('Post the summary to the team')
    // skip one more so the shots show it
    await row(page, 's3').hover()
    await row(page, 's3').getByRole('button', { name: 'Skip step 3' }).click()
    await expect(row(page, 's3')).toHaveAttribute('data-status', 'skipped')
    await shot(page, theme, 'plan-running')
  })

  await test.step('Pause: asked now, held at the next step boundary; the character sleeps; the working row is gone', async () => {
    await card(page).getByRole('button', { name: 'Pause' }).click()
    await expect(card(page).locator('.sp-chip')).toContainText('Pausing after this step')
    await expect(card(page).locator('.sp-pause')).toHaveText(/Resume/)
    await expect(card(page).locator('.sp-chip')).toContainText('Paused', { timeout: 20_000 }) // 9 s hold, then the tool round, then the boundary
    await expect(card(page).locator('.sp-chip')).not.toContainText('Pausing')
    await expect(page.locator('.typing-row')).toHaveCount(0)
    await expect(row(page, 's2').locator('.crewmate')).toHaveCount(1)
    await expect(row(page, 's2')).toContainText('Paused after this step')
    await shot(page, theme, 'plan-paused')
    // the owner's choices survived the Bot's own rewrite of its list
    await expect(row(page, 's3')).toHaveAttribute('data-status', 'skipped')
    await expect(row(page, 's4')).toContainText('three cheapest')
  })

  await test.step('Resume: the run continues to the end', async () => {
    await card(page).getByRole('button', { name: 'Resume' }).click()
    await expect(card(page)).toHaveCount(0, { timeout: 20_000 }) // all steps done: the card leaves with the run
  })
})

test('plan card: a step waiting on an approval says Needs you and links to the real card', async ({ page, theme }) => {
  await ask(page, 'steer need demo')
  await expect(card(page)).toBeVisible({ timeout: 20_000 })
  await expect(row(page, 's2')).toHaveAttribute('data-status', 'needs', { timeout: 20_000 })
  await expect(card(page).locator('.sp-chip')).toContainText('Needs you')
  await expect(card(page).locator('.sp-need')).toHaveCount(0) // no second approval card inside the plan
  await expect(row(page, 's2')).toContainText('Waiting for your approval')
  await shot(page, theme, 'plan-needs-you')
  await row(page, 's2').getByRole('button', { name: 'Show' }).click() // scrolls to and flashes the real card
  await expect(page.locator('.entry-flash')).toHaveCount(1)
  await page.locator('.transcript').getByRole('button', { name: 'Not now' }).click()
  await expect(card(page).locator('.sp-show')).toHaveCount(0, { timeout: 15_000 })
})

test('plan card: stop during a pause ends the run', async ({ page }) => {
  await ask(page, 'steer plan demo')
  await expect(card(page)).toBeVisible({ timeout: 20_000 })
  await card(page).getByRole('button', { name: 'Pause' }).click()
  await expect(card(page).locator('.sp-chip')).toContainText('Paused', { timeout: 20_000 })
  const box = page.getByRole('textbox', { name: 'Message' }) // Stop is a typed stop-intent while a turn is busy (no button)
  await box.fill('stop'); await box.press('Enter')
  await expect(card(page)).toHaveCount(0, { timeout: 15_000 })
})
