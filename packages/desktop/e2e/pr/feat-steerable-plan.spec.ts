import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import type { Box } from '../fixtures'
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
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  // a message typed in the first moments after switching Bots can be dropped by the composer's draft reset: resend until it shows
  for (let i = 0; i < 4; i++) {
    await box.fill(text); await box.press('Enter')
    if (await page.locator('.bubble.user', { hasText: text }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
}
const card = (page: Page) => page.locator('.steer-plan')
// The band pill and the plan chip share one status word (the chip may add " · step N"; the pill may add the elapsed time).
const agree = async (page: Page, word: string) => {
  if (!(await page.locator('.wi-pill').count())) await page.keyboard.press('ControlOrMeta+i') // "This thread" is in the details pane
  await expect.poll(() => page.evaluate(() => [document.querySelector('.wi-pill')?.textContent ?? '', document.querySelector('.sp-chip')?.textContent ?? ''].map((t) => t.split(' · ')[0]))).toEqual([word, word])
}
const row = (page: Page, id: string) => card(page).locator(`[data-step="${id}"]`)
const shot = async (page: Page, theme: string, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); const v = await page.evaluate(() => ({ width: innerWidth, height: innerHeight })); await page.screenshot({ path: `${SHOTS}/${name}-${v ? `${v.width}x${v.height}-` : ''}${theme}.png` }) } }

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
    await expect(card(page).locator('.sp-chip')).toContainText(/Working|Thinking/)
    await page.keyboard.press('ControlOrMeta+i')
    await expect.poll(() => page.evaluate(() => { const [a, b] = [document.querySelector('.wi-pill'), document.querySelector('.sp-chip')].map((e) => (e?.textContent ?? '').split(' · ')[0]); return a === b && ['Working', 'Thinking'].includes(a!) })).toBe(true)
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
  await agree(page, 'Needs you')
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
  await expect(card(page).locator('.sp-chip')).toContainText('Ready', { timeout: 15_000 }) // the run ended; the plan stays, ready to edit or continue
  await expect(card(page).getByRole('button', { name: 'Pause' })).toHaveCount(0)
})

test('plan card: edit, add, move and remove steps with no run going; Enter saves, Escape cancels', async ({ page }) => {
  await ask(page, 'steer fail demo')
  await expect(card(page).locator('.sp-chip')).toContainText('Ready', { timeout: 20_000 })
  await expect(card(page).getByRole('button', { name: 'Pause' })).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: /to replan/ })).toBeVisible()
  await row(page, 's5').hover()
  await expect(row(page, 's5').getByRole('button', { name: 'Move step 5 up' })).toHaveCount(0) // s4 failed, so s5 cannot pass it
  await card(page).getByRole('button', { name: 'Add a step', exact: true }).click()
  const add = card(page).getByRole('textbox', { name: 'New step' })
  await add.fill('Check parking'); await add.press('Escape')
  await expect(card(page).locator('.sp-row')).toHaveCount(5)
  await card(page).getByRole('button', { name: 'Add a step', exact: true }).click()
  await card(page).getByRole('textbox', { name: 'New step' }).fill('Check parking')
  await card(page).getByRole('textbox', { name: 'New step' }).press('Enter')
  await expect(card(page).locator('.sp-row')).toHaveCount(6)
  const added = card(page).locator('.sp-row', { hasText: 'Check parking' })
  await added.hover()
  await added.getByRole('button', { name: /Remove step/ }).click()
  await expect(card(page).locator('.sp-row')).toHaveCount(5)
})

test('plan card: a failed step shows Retry; Edit then Retry starts a new turn in the same thread', async ({ page, theme }) => {
  await ask(page, 'steer fail demo')
  await expect(card(page).locator('.sp-chip')).toContainText('Ready', { timeout: 20_000 })
  await expect(row(page, 's2')).toHaveAttribute('data-status', 'failed')
  await expect(row(page, 's2').getByRole('button', { name: 'Retry step 2' })).toBeVisible()
  await shot(page, theme, 'plan-failed')
  await row(page, 's2').hover()
  await row(page, 's2').getByRole('button', { name: 'Edit step 2' }).click()
  const input = row(page, 's2').getByRole('textbox', { name: 'Step text' })
  await input.fill('Request quotes from two venues')
  await row(page, 's2').getByRole('button', { name: 'Save and retry' }).click()
  await expect(page.locator('.transcript')).toContainText('Retry step 2: Request quotes from two venues', { timeout: 15_000 })
  await expect(card(page)).toHaveCount(0, { timeout: 20_000 }) // the retried plan finished
})

test('plan card: ask the Bot to replan, review the diff, Use this plan keeps the finished step', async ({ page, theme }) => {
  await ask(page, 'steer fail demo')
  await expect(card(page).locator('.sp-chip')).toContainText('Ready', { timeout: 20_000 })
  await expect(page.locator('.composer').getByRole('button', { name: /stop/i })).toHaveCount(0, { timeout: 20_000 }) // the run is over: a replan asked while it winds down is a 409
  await page.waitForTimeout(500)
  await card(page).getByRole('button', { name: /to replan/ }).click()
  const why = card(page).getByRole('textbox', { name: 'What changed' })
  await why.fill('the venue is closed'); await why.press('Enter')
  await expect(card(page).locator('.sp-diff')).toBeVisible({ timeout: 20_000 })
  await expect(card(page).locator('.sp-diff .ad')).toContainText('Book the backup room')
  await expect(card(page).locator('.sp-diff .rm', { hasText: 'Find venues near the office' })).toHaveCount(0) // a finished step is never removed
  await shot(page, theme, 'plan-replan-diff')
  await card(page).getByRole('button', { name: 'Use this plan' }).click()
  await expect(card(page).locator('.sp-diff')).toHaveCount(0)
  await expect(row(page, 's1')).toHaveAttribute('data-status', 'done')
  await expect(row(page, 's2')).toContainText('Call the venue instead')
  await expect(card(page).locator('.sp-row')).toHaveCount(3)
})

// Under the tab strip and the work-item band, solo and tiled (the 900px window is under the split threshold: solo only).
test('plan card sits under the strip, solo and in a split pane', async ({ page, env, theme }, info) => {
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  const name = bot() // the same Bot the card is asked of (ask() used to take the next one)
  await ask(page, 'steer plan demo', name)
  await expect(card(page)).toBeVisible({ timeout: 20_000 })
  const top = async () => {
    const strip = await page.locator('.wb-strip').boundingBox(), c = await card(page).first().boundingBox()
    expect(c, 'card is laid out').toBeTruthy()
    expect(c!.y, 'the card starts below the strip').toBeGreaterThanOrEqual(strip!.y + strip!.height - 1)
    const vp = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    expect(c!.y + c!.height).toBeLessThanOrEqual(vp.height)
  }
  await top()
  await expect(card(page).locator('.sp-chip')).toBeVisible()
  await expect(card(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await shot(page, theme, 'plan-solo-strip')
  if (!info.project.name.startsWith('small')) {
    const bots = await call('GET', '/api/agents') as { id: string; name: string }[]
    const b = bots.find((x) => x.name === name)!
    // a new thread through the app (⌘T, then the Bot): the app opens a tab for threads it made itself
    await page.keyboard.press('ControlOrMeta+t')
    await page.getByRole('listbox', { name: 'New tab choices' }).locator('.wb-nt-botbtn', { hasText: name }).click()
    await expect(page.locator('.wb-tab.on')).toBeVisible()
    const twoTab = (await page.locator('.wb-tab.on').getAttribute('data-tab'))!
    const sb = (await page.locator('.wb-stage').boundingBox()) as Box
    const dt = async (sel: string) => page.evaluate(([srcSel, x, y]) => {
      const src = document.querySelector(srcSel as string)!
      const d = new DataTransfer()
      const fire = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: d, clientX: x as number, clientY: y as number }))
      fire(src, 'dragstart'); const over = document.elementFromPoint(x as number, y as number)!
      fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(src, 'dragend')
    }, [sel, sb.x + sb.width * 0.95, sb.y + sb.height * 0.5] as const)
    await dt(`.rail-bot[data-id="${b.id}"]`) // the running thread is the Bot's Main chat (a pane source, #828): dragging the Bot from the rail tiles it beside the new thread
    await expect(page.locator('.tile')).toHaveCount(2)
    const tile = page.locator('.tile', { has: card(page) })
    await expect(tile).toHaveCount(1) // the card belongs to the pane of its own thread
    const tb = (await tile.boundingBox())!, cb = (await card(page).boundingBox())!
    expect(cb.x).toBeGreaterThanOrEqual(tb.x - 1)
    expect(cb.x + cb.width).toBeLessThanOrEqual(tb.x + tb.width + 1)
    expect(cb.y).toBeGreaterThanOrEqual(tb.y - 1)
    await shot(page, theme, 'plan-split')
    await page.keyboard.press('Escape')
  }
  await page.keyboard.press('Escape')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('stop'); await box.press('Enter')
})

// A solo pane: Bot bubbles sit flush left inside the transcript, with no character, and the column is capped and centered.
test('reply bubble sits inside the pane, no avatar, column capped at 1040', async ({ page, env }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(readFileSync(env.fakeScript, 'utf8')), 'ava-hi': { match: 'ava hi', tool: 'none', input: {}, reply: 'Hello there.' } }))
  await ask(page, 'ava hi')
  const bub = page.locator('.transcript.bubbles .bub-agent .assistant').first()
  await expect(bub).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500) // the enter animation
  await expect(page.locator('.turn-ava')).toHaveCount(0)
  const a = (await bub.boundingBox())!, t = (await page.locator('.transcript').first().boundingBox())!, c = (await page.locator('.transcript-col').first().boundingBox())!
  expect(a.x).toBeGreaterThanOrEqual(t.x)
  expect(a.x + a.width).toBeLessThanOrEqual(t.x + t.width)
  expect(c.width).toBeLessThanOrEqual(1040)
})
