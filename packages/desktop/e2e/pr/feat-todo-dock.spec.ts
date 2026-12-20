import { deleteBotsItCreates, expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// DOCK_SHOTS=<dir> saves screenshots (collapsed, expanded, done), named by theme.
const SHOTS = process.env.DOCK_SHOTS
const STEPS = ['Find venues near the office', 'Request quotes from the top three', 'Email the venue to hold Friday', 'Check the calendar for clashes', 'Summarise the options', 'Post the summary to the team', 'Archive the thread']
const plan = (s: string[]) => ({ todos: STEPS.map((content, i) => ({ id: `d${i + 1}`, content, status: s[i] ?? 'pending' })) })
const ENTRIES = {
  'dock-demo': { match: 'dock demo', tool: '', input: {}, steps: [
    { tool: 'todo_write', holdMs: 7000, input: plan(['in_progress']) },
    { tool: 'todo_write', holdMs: 7000, input: plan(['completed', 'completed', 'cancelled', 'in_progress']) }, // one cancelled, one running
    { tool: 'todo_write', holdMs: 6000, input: plan(['completed', 'completed', 'cancelled', 'completed', 'completed', 'completed', 'completed']) },
  ] },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const dock = (page: Page) => page.locator('.sp-dock')
const bar = (page: Page) => dock(page).locator('.sp-bar')
const shot = async (page: Page, theme: string, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` }) } }

deleteBotsItCreates()
test('todo dock: docked above the composer, collapsed by default, expands capped at 40% of the chat, live updates, Done then hides', async ({ page, env, theme }) => {
  // A Bot of its own: a shared Bot may still carry the plan of an earlier spec in the worker, which the dock would show instead of this one's.
  const made = await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Dock Bot' }) })
  expect(made.ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, 'Dock Bot')
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) {
    await box.fill('dock demo'); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'dock demo' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })

  await test.step('collapsed: the current step and "n of m"; it sits above the composer, never over it', async () => {
    await expect(bar(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(bar(page)).toContainText('Find venues near the office')
    await expect(bar(page)).toContainText('0 of 7')
    await expect(dock(page).locator('.sp-row')).toHaveCount(0)
    const d = (await dock(page).boundingBox())!, c = (await page.locator(`${SHOWN_CHAT} .composer`).boundingBox())!, chat = (await shownChat(page).root.first().boundingBox())!
    expect(d.y + d.height, 'above the composer').toBeLessThanOrEqual(c.y + 1)
    expect(d.y, 'inside the chat').toBeGreaterThanOrEqual(chat.y)
    expect(d.width, 'in the column').toBeLessThanOrEqual(960)
    await shot(page, theme, 'dock-collapsed')
  })

  await test.step('expand: all steps, 13px text, 28px rows, list capped at 40% of the chat', async () => {
    await bar(page).click()
    await expect(bar(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(dock(page).locator('.sp-row')).toHaveCount(7)
    const m = await dock(page).evaluate((el) => {
      const row = el.querySelector('.sp-row')!, body = el.querySelector('.sp-body')!, chat = el.closest('.chat')!
      return { fs: getComputedStyle(row.querySelector('.sp-text')!).fontSize, h: row.getBoundingClientRect().height, body: body.getBoundingClientRect().height, chat: chat.getBoundingClientRect().height, radius: getComputedStyle(el).borderTopLeftRadius }
    })
    expect(m.fs).toBe('13px'); expect(m.h).toBeGreaterThanOrEqual(28); expect(m.h).toBeLessThan(48)
    expect(m.body).toBeLessThanOrEqual(m.chat * 0.4 + 1)
    expect(m.radius).toBe('12px')
    const d = (await dock(page).boundingBox())!, c = (await page.locator(`${SHOWN_CHAT} .composer`).boundingBox())!
    expect(d.y + d.height, 'expanded still above the composer').toBeLessThanOrEqual(c.y + 1)
    await shot(page, theme, 'dock-expanded')
  })

  await test.step('live: a cancelled step is struck through, the next one runs, the count follows', async () => {
    const r = (id: string) => dock(page).locator(`[data-step="${id}"]`)
    await expect(r('d3')).toHaveAttribute('data-status', 'skipped', { timeout: 25_000 })
    expect(await r('d3').locator('.sp-text').evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('line-through')
    await expect(r('d4')).toHaveAttribute('data-status', 'running')
    await expect(r('d1')).toHaveAttribute('data-status', 'done')
    await expect(bar(page)).toContainText('2 of 6') // the cancelled step is not counted
  })

  await test.step('Done · n of n shows briefly, then the dock hides; the record stays in the transcript', async () => {
    await expect(dock(page)).toHaveAttribute('data-state', 'done', { timeout: 25_000 })
    await expect(bar(page)).toContainText('Done')
    await expect(bar(page)).toContainText('6 of 6')
    await shot(page, theme, 'dock-done')
    await expect(dock(page)).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.sp-record')).toContainText('6 of 6 done')
  })
})
