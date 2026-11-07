import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const SHOTS = process.env.STOP_REPLY_SHOTS // dir for a row screenshot
const ENTRIES = {
  'stop-reply': { match: 'stop reply hold', tool: 'calendar_list', input: {}, holdMs: 60_000 },
  'stop-reply-next': { match: 'stop reply queued', tool: 'calendar_list', input: {}, holdMs: 2500 },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

async function ask(page: Page, text: string, name: string, queue = false) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press(queue ? 'Alt+Enter' : 'Enter')
}
const row = (page: Page) => page.locator('.typing-row')
const stop = (page: Page) => row(page).getByRole('button', { name: 'Stop this reply' })

test('Stop this reply: on the working row, stops only that reply, the queue still runs, gone after', async ({ page }) => {
  await ask(page, 'stop reply hold', 'Bot 03')
  await expect(row(page)).toContainText(/Reading your calendar|Thinking/, { timeout: 20_000 }) // the phrase now clears 1.5 s after its tool ends

  await test.step('a. findable, composer has no Stop, steady position', async () => {
    await expect(stop(page)).toBeVisible()
    await expect(page.locator('.composer').getByRole('button', { name: /stop/i })).toHaveCount(0) // no Send/Stop swap
    const x = async () => (await stop(page).boundingBox())!.x
    const x0 = await x()
    await expect.poll(async () => Math.abs((await x()) - x0)).toBeLessThan(1) // label changes (tool phrase, thinking) must not slide it
    const h = (await row(page).boundingBox())!.height
    expect(h).toBeLessThan(40)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await row(page).screenshot({ path: `${SHOTS}/stop-row.png` }) }
  })

  await test.step('b. queue a message, click Stop: the turn ends fast, the queued one still runs', async () => {
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('stop reply queued'); await box.press('Alt+Enter')
    const t0 = Date.now()
    await stop(page).click()
    // the held turn ends (hold is 60 s); the queued message's own turn then shows its row
    await expect.poll(() => row(page).innerText().catch(() => ''), { timeout: 15_000 }).toMatch(/Reading your calendar|Thinking/)
    expect(Date.now() - t0).toBeLessThan(15_000)
  })

  await test.step('c. nothing left to stop once everything ended', async () => {
    await expect(row(page)).toHaveCount(0, { timeout: 25_000 })
    await expect(stop(page)).toHaveCount(0)
  })
})
