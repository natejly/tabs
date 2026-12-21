import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const ENTRIES = { 'stop-reply': { match: 'stop reply hold', tool: 'calendar_list', input: {}, holdMs: 60_000 } }
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

async function ask(page: Page, text: string, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}

test('a running reply has no "Stop this reply" button; the stop shortcut still ends it', async ({ page }) => {
  await ask(page, 'stop reply hold', 'Bot 03')
  const row = page.locator(`${SHOWN_CHAT} .typing-row`)
  await expect(row).toContainText(/Reading your calendar/, { timeout: 20_000 }) // a run exists by then: an interrupt sent while only "Thinking" (send still in flight) is dropped
  await expect(page.getByRole('button', { name: 'Stop this reply' })).toHaveCount(0)
  await expect(page.locator('.turn-stop, .row-stop')).toHaveCount(0)

  const req = page.waitForRequest((r) => /\/api\/interrupt$/.test(r.url()) && r.method() === 'POST', { timeout: 5000 })
  await page.keyboard.press(`${MOD}+.`)
  await req
  // the 60 s hold ends well before its timeout: the working row goes away
  await expect(row).toHaveCount(0, { timeout: 15_000 })
})
