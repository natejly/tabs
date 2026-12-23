import { readFileSync, writeFileSync } from 'node:fs'
import type { Page, Request } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'

// Send now on a message waiting for the running turn: the bubble goes up into the transcript on the press and its waiting row (label and buttons) goes with it.
// One entry, read two ways, so it is never on screen twice or not at all. A refused send puts it back in the waiting list with Send now.

let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    // the turn's first model step is held (Send now cuts it and the message is read); the second keeps the turn busy, so the messages queued behind it keep waiting
    'snm-seq': { match: 'snm seq', steps: [{ tool: 'calendar_list', input: {}, holdMs: 40_000 }, { tool: 'calendar_list', input: {}, holdMs: 35_000 }], final: 'snm seq done' },
  }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
async function say(page: Page, text: string) { await box(page).fill(text); await box(page).press('Enter') }
const bubbles = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`).filter({ hasText: t })
const row = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .msg-user`).filter({ hasText: t })
const sendNow = (page: Page, t: string) => row(page, t).getByRole('button', { name: 'Send now' })
const waiting = (page: Page) => page.locator(`${SHOWN_CHAT} .bubble.user.queued`)
/** The owner's bubbles of this test, top to bottom. */
const order = (page: Page) => page.locator(`${SHOWN_CHAT} .transcript-col .bubble.user`).evaluateAll((els) => els.map((e) => (e.querySelector('[data-testid="user-text"]')?.textContent ?? '').trim()).filter((t) => t.startsWith('snm')))
const isNow = (r: Request) => /\/api\/queued\//.test(r.url()) && r.method() === 'POST' && /"action":"now"/.test(r.postData() ?? '')

type E = { url: string; token: string }
/** "Queue for after" (Alt+Enter in Dev mode), through the API: held behind the turn until it ends. */
async function queueBehind(env: E, bot: string, text: string) {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const r = await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: agents.find((a) => a.name === bot)!.id, text, queue: true, messageId: crypto.randomUUID() }) })
  expect(((await r.json()) as { mode?: string }).mode).toBe('queued')
}

/** A running turn with three messages waiting, in this order: one held behind the turn, one typed into it (a steer), one more held behind it. */
async function queueThree(page: Page, env: E, bot: string) {
  await page.locator('.rail').waitFor()
  await openBotChat(page, bot)
  await say(page, 'snm seq go')
  await expect(page.locator('.presence')).toBeVisible()
  await expect(bubbles(page, 'snm seq go')).not.toHaveClass(/sending|queued/) // the server has it and its turn runs: what follows waits for it
  await queueBehind(env, bot, 'snm one')
  await expect(bubbles(page, 'snm one')).toHaveClass(/queued/)
  await say(page, 'snm hold two')
  await expect(bubbles(page, 'snm hold two')).toHaveClass(/queued/)
  await queueBehind(env, bot, 'snm three')
  await expect(bubbles(page, 'snm three')).toHaveClass(/queued/)
  await expect(page.locator(`${SHOWN_CHAT} .send-waiting .queued-actions`)).toHaveCount(3) // the server holds all three
  expect(await order(page)).toEqual(['snm seq go', 'snm one', 'snm hold two', 'snm three'])
}

test.describe('Send now on a waiting message', () => {
  test('the bubble goes up at once and its waiting row goes away; the others stay queued in order, across a chat switch and a reload', async ({ page, env }) => {
    test.setTimeout(180_000)
    await queueThree(page, env, 'Bot 18')
    const sent: Request[] = []
    page.on('request', (r) => { if (isNow(r)) sent.push(r) })
    // The server answers late: the bubble must not wait for it.
    let release = () => {}
    const gate = new Promise<void>((r) => { release = r })
    let answered = 0
    await page.route('**/api/queued/**', async (r) => { await gate; await r.continue(); answered++ })
    await sendNow(page, 'snm hold two').dblclick() // a double press sends once, and its second click does not reach the row that slides up under the pointer
    await expect(bubbles(page, 'snm hold two')).not.toHaveClass(/queued/)
    await expect(bubbles(page, 'snm hold two')).toHaveCount(1) // not in both places, not in neither
    await expect(row(page, 'snm hold two').locator('.send-waiting')).toHaveCount(0) // no stale label, no buttons
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    await expect(waiting(page)).toHaveCount(2)
    release()
    await expect.poll(() => answered).toBe(1)
    await page.unroute('**/api/queued/**')
    // The server agrees (the turn is still running): same place, still one copy, the other two still wait in their order.
    expect(sent.length).toBe(1)
    await expect(page.locator(`${SHOWN_CHAT} .send-waiting .queued-actions`)).toHaveCount(2)
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    await expect(page.getByText('snm seq done')).toHaveCount(0)
    // Another chat and back.
    await openBotChat(page, 'Bot 17')
    await openBotChat(page, 'Bot 18')
    await expect(bubbles(page, 'snm hold two')).not.toHaveClass(/queued/)
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    // A reload reads the server's state alone.
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Bot 18')
    await expect(bubbles(page, 'snm three')).toBeVisible()
    await expect(bubbles(page, 'snm hold two')).toHaveCount(1)
    await expect(bubbles(page, 'snm hold two')).not.toHaveClass(/queued/)
    await expect(waiting(page)).toHaveCount(2)
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    // The turn ends and the Bot reads the rest: nothing waits, nothing is doubled, and the sent bubble did not move again.
    await expect(page.getByText('snm seq done')).toBeVisible({ timeout: 60_000 })
    await expect(waiting(page)).toHaveCount(0, { timeout: 60_000 })
    for (const t of ['snm one', 'snm hold two', 'snm three']) await expect(bubbles(page, t)).toHaveCount(1)
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    expect(sent.length).toBe(1)
  })

  test('a failed send comes back to the waiting list with Send now, and the retry works', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 500' })
    test.setTimeout(120_000)
    await queueThree(page, env, 'Bot 19')
    let failed = 0
    await page.route('**/api/queued/**', async (r) => { failed++; await r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'snm boom' }) }) })
    await sendNow(page, 'snm hold two').click()
    await expect.poll(() => failed).toBe(1)
    // Not lost and not sent: it waits again, in its old place, with its buttons.
    await expect(bubbles(page, 'snm hold two')).toHaveClass(/queued/)
    await expect(bubbles(page, 'snm hold two')).toHaveCount(1)
    await expect(sendNow(page, 'snm hold two')).toBeEnabled()
    await expect(waiting(page)).toHaveCount(3)
    expect(await order(page)).toEqual(['snm seq go', 'snm one', 'snm hold two', 'snm three'])
    await page.unroute('**/api/queued/**')
    await page.waitForTimeout(600) // past the double-press guard
    await sendNow(page, 'snm hold two').focus() // retry, by keyboard: in a narrow window the error toast still covers the button
    await page.keyboard.press('Enter')
    await expect(bubbles(page, 'snm hold two')).not.toHaveClass(/queued/)
    await expect(page.locator(`${SHOWN_CHAT} .send-waiting .queued-actions`)).toHaveCount(2)
    expect(await order(page)).toEqual(['snm seq go', 'snm hold two', 'snm one', 'snm three'])
    await expect(page.getByText('snm seq done')).toBeVisible({ timeout: 60_000 })
    await expect(waiting(page)).toHaveCount(0, { timeout: 60_000 })
    for (const t of ['snm one', 'snm hold two', 'snm three']) await expect(bubbles(page, t)).toHaveCount(1)
  })
})
