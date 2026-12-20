import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// Switch-back shows what streamed while the chat was hidden with no round trip: the always-open global stream fills the chat cache (lib/chatCache.ts).
// The ticket POST and /events stream are held after the switch, so the text can only come from the cache. Fake provider, scripted reply.
const MARKER = 'PERF138C-END-MARKER'
const ENTRIES = { 'perf138c': { match: 'perf138c stream', tool: 'x', input: {}, flow: [{ say: { text: `streaming while hidden ${MARKER}`, ms: 3000 } }] } }
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

async function open(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
}

test('switching back shows the reply that finished while the chat was hidden, without a ticket or events round trip', async ({ page }) => {
  await open(page, 'Bot 03')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('perf138c stream'); await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .transcript .msg-user`).last()).toContainText('perf138c stream')
  await open(page, 'Bot 04') // Bot 03 is now hidden (kept alive) while its reply streams
  // Let it finish on the server, then hold every new stream/ticket request so only the cache can supply the text.
  await page.waitForTimeout(6000)
  await page.evaluate(() => {
    const orig = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      if (/\/api\/events\/ticket|\/events\?/.test(url)) return new Promise<Response>(() => {})
      return orig(input, init)
    }
  })
  await open(page, 'Bot 03')
  await expect(page.locator(`${SHOWN_CHAT} .transcript`).filter({ hasText: MARKER })).toBeVisible({ timeout: 1500 })
})
