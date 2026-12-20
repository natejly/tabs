import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// PLAN_DOCK_SHOTS=<dir> saves screenshots (collapsed, expanded), named by project and theme.
const SHOTS = process.env.PLAN_DOCK_SHOTS
const STEPS = ['Find problem set 5 and retrieve the course notes', 'Read the linked PDF', 'Work through the problems', 'Check the answers', 'Write up the solutions', 'Format the document', 'Send it to the owner', 'Archive the thread']
const plan = { todos: STEPS.map((content, i) => ({ id: `c${i + 1}`, content, status: i === 0 ? 'in_progress' : 'pending' })) }
const ENTRIES = { 'plan cleanup': { match: 'plan cleanup', tool: '', input: {}, steps: [{ tool: "todo_write", holdMs: 1500, input: plan }, { tool: "todo_write", holdMs: 40_000, input: plan }] } }
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2)) })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const dock = (page: Page) => page.locator('.sp-dock')
const rect = (page: Page, sel: string) => page.locator(sel).last().evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height } })

test('plan lives in the dock only; expanding it keeps the last line and the status line visible; status line is bigger', async ({ page, theme }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  const shot = async (name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}-${theme}.png` }) } }
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 4; i++) {
    await box.fill('plan cleanup'); await box.press('Enter')
    if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'plan cleanup' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
  }
  await expect(dock(page)).toBeVisible({ timeout: 20_000 })
  const status = page.locator(`${SHOWN_CHAT} .typing-row .activity-line`).last()
  await expect(status).toBeVisible({ timeout: 20_000 })

  await test.step('no plan card or "Added n tasks" line in the transcript while the dock shows the plan', async () => {
    await expect(page.locator('.sp-record, .plan-card')).toHaveCount(0)
    await expect(page.locator(`${SHOWN_CHAT} .transcript`).getByText(/Added \d+ tasks|New task/)).toHaveCount(0)
  })

  await test.step('collapsed: roomier bar, clear gaps, status line at message size', async () => {
    const fs = await status.evaluate((el) => getComputedStyle(el).fontSize)
    const msg = await page.locator(`${SHOWN_CHAT} .bubble.user`).last().evaluate((el) => getComputedStyle(el).fontSize)
    expect(parseFloat(fs)).toBeGreaterThanOrEqual(parseFloat(msg) - 1)
    expect(parseFloat(fs)).toBeGreaterThan(13)
    const d = await rect(page, '.sp-dock'), c = await rect(page, 'form.composer'), s = await rect(page, '.typing-row')
    expect(d.height).toBeGreaterThanOrEqual(44); expect(d.height).toBeLessThan(60) // one line, thin bezel
    expect(c.top - d.bottom, 'dock to composer').toBeGreaterThanOrEqual(15)
    expect(d.top - s.bottom, 'status line to dock').toBeGreaterThanOrEqual(8)
    await shot('dock-collapsed')
  })

  await test.step('expanded: capped at 40% of the chat, the last message and the status line stay above it', async () => {
    await dock(page).locator('.sp-bar').click()
    await expect(dock(page).locator('.sp-row')).toHaveCount(STEPS.length)
    await page.waitForTimeout(400)
    const chat = await rect(page, '.chat')
    const d = await rect(page, '.sp-dock'), s = await rect(page, '.typing-row'), m = await rect(page, '.bubble.user')
    expect(await dock(page).locator('.sp-body').evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(chat.height * 0.4 + 1)
    expect(s.bottom, 'status line above the dock').toBeLessThanOrEqual(d.top + 1)
    expect(m.bottom, 'last message above the dock').toBeLessThanOrEqual(d.top + 1)
    const tr = await rect(page, '.transcript')
    expect(s.top, 'status line inside the scroll area').toBeGreaterThanOrEqual(tr.top)
    await shot('dock-expanded')
  })

  await test.step('collapse restores the room', async () => {
    await dock(page).locator('.sp-bar').click()
    await expect(dock(page).locator('.sp-row')).toHaveCount(0)
    await page.waitForTimeout(400)
    const d = await rect(page, '.sp-dock'), s = await rect(page, '.typing-row')
    expect(s.bottom).toBeLessThanOrEqual(d.top + 1)
    expect(d.height).toBeGreaterThanOrEqual(44)
  })
})
