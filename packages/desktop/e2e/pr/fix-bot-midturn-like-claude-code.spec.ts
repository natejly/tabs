import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'

// A message typed while a Bot works behaves like Claude Code: Enter goes into the running turn and is read with the next tool result (no cut, no new turn),
// Ctrl/Cmd+Enter sends it now (cuts the step in flight), Esc interrupts, a side turn starts only from the owner's explicit "New request", and no bubble stays "Queued".
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    // the model's first step is held 4 s, then it calls a tool; its next step (after the tool result) is the final reply
    'mm-seq': { match: 'mm seq', steps: [{ tool: 'calendar_list', input: {}, holdMs: 4000 }], final: 'seq done' },
    // the same, held 40 s: only a cut can end the wait in time
    'mm-now': { match: 'mm now', steps: [{ tool: 'calendar_list', input: {}, holdMs: 40_000 }], final: 'now done' },
    'mm-esc': { match: 'mm esc', reply: 'esc reply', holdMs: 40_000 },
    'mm-main': { match: 'zz primary', reply: 'main reply', holdMs: 12_000 },
    'mm-stick': { match: 'mm stick', reply: 'stick reply', holdMs: 40_000 },
  }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const user = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: t }).last()
const stopBtn = (page: Page) => page.getByRole('button', { name: /^Stop/ })
async function say(page: Page, text: string, key = 'Enter') { await box(page).fill(text); await box(page).press(key) }
const transcript = async (env: { url: string; token: string }, name: string) => {
  const h = { authorization: `Bearer ${env.token}` }
  const id = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((a) => a.name === name)!.id
  const r = (await (await fetch(`${env.url}/api/agents/${id}/transcript?limit=100`, { headers: h })).json()) as { entries: { entryId: string; seq: number; body: Record<string, unknown> }[] }
  return r.entries
}

test('Enter mid-turn: muted at once, no cut, read with the next tool result of the same turn, one reply', async ({ page, env }) => {
  test.setTimeout(90_000)
  await openBotChat(page, 'Bot 17')
  await say(page, 'mm seq go')
  await expect(box(page)).toHaveAttribute('aria-description', /Enter queues, .*Enter sends now, Esc interrupts/) // the placeholder itself is cut to the 760px box; the full hint rides in aria-description
  await say(page, 'mm second thought')
  await expect(user(page, 'mm second thought')).toHaveClass(/queued/) // at once
  await page.waitForTimeout(1500)
  // pinned: the waiting bubble is the lowest owner bubble, and the order unit test covers output arriving above it
  const bottoms = await page.locator(`${SHOWN_CHAT} .transcript .bubble.user`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom))
  expect(bottoms.at(-1)).toBe(Math.max(...bottoms))
  await expect(user(page, 'mm second thought')).toHaveClass(/queued/) // the held model step was not cut, and nothing delivered it yet
  await expect(page.getByText('seq done')).toBeVisible({ timeout: 30_000 })
  await expect(user(page, 'mm second thought')).not.toHaveClass(/queued/) // delivered
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0)
  await expect(page.getByText('seq done')).toHaveCount(1) // one turn, one reply
  await expect(page.getByText('Not sent')).toHaveCount(0)
  // it sits after the tool card the turn ran, where the model met it
  const e = await transcript(env, 'Bot 17')
  const tool = e.find((x) => x.body.kind === 'tool_call')!
  const msg = e.find((x) => x.body.kind === 'user_message' && x.body.text === 'mm second thought')!
  expect(msg.body.deliveredSeq as number).toBeGreaterThanOrEqual(tool.seq)
})

test('Ctrl/Cmd+Enter sends now: the step in flight is cut and the message is read within seconds', async ({ page }) => {
  test.setTimeout(90_000)
  await openBotChat(page, 'Bot 18')
  await say(page, 'mm now go')
  await expect(box(page)).toHaveAttribute('aria-description', /Esc interrupts/)
  const t0 = Date.now()
  await say(page, 'mm cut here', 'ControlOrMeta+Enter')
  await expect(page.getByText('now done')).toBeVisible({ timeout: 15_000 }) // the step was held 40 s
  expect(Date.now() - t0).toBeLessThan(15_000)
  await expect(user(page, 'mm cut here')).not.toHaveClass(/queued/)
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0)
})

test('Ctrl/Cmd+Enter on an empty box pushes what is queued; Esc closes the / list first, then interrupts', async ({ page }) => {
  test.setTimeout(90_000)
  await openBotChat(page, 'Bot 19')
  await say(page, 'mm esc go')
  await expect(box(page)).toHaveAttribute('aria-description', /Esc interrupts/)
  await say(page, 'mm queued while busy')
  await expect(user(page, 'mm queued while busy')).toHaveClass(/queued/)
  await box(page).press('ControlOrMeta+Enter') // empty box: send what is waiting now
  await expect(user(page, 'mm queued while busy')).not.toHaveClass(/queued/, { timeout: 15_000 })
  await box(page).fill('/')
  await expect(page.locator('.slash-list')).toBeVisible()
  await box(page).press('Escape')
  await expect(page.locator('.slash-list')).toHaveCount(0)
  await expect(box(page)).toHaveAttribute('aria-description', /Esc interrupts/) // still running: the first Esc only closed the list
  await box(page).fill('')
  await box(page).press('Escape')
  await expect(box(page)).not.toHaveAttribute('aria-description', /Esc interrupts/, { timeout: 15_000 }) // the turn is over
})

test('a side turn starts only from "New request": plain Enter waits for the turn, the button answers alongside it', async ({ page }) => {
  test.setTimeout(90_000)
  await openBotChat(page, 'Bot 20')
  await say(page, 'zz primary go')
  await expect(box(page)).toHaveAttribute('aria-description', /Esc interrupts/)
  await say(page, 'mm plain unrelated question')
  await page.waitForTimeout(2500)
  await expect(page.getByText(/Mock reply:/).filter({ hasText: 'mm plain unrelated question' })).toHaveCount(0) // no automatic side turn
  await expect(user(page, 'mm plain unrelated question')).toHaveClass(/queued/)
  await box(page).fill('mm side quick question')
  await page.getByRole('button', { name: 'New request' }).click()
  await expect(page.getByText(/Mock reply:/).filter({ hasText: 'mm side quick question' })).toBeVisible({ timeout: 8000 }) // answered while the main turn is still held
  await expect(page.getByText('main reply')).toHaveCount(0)
  await expect(page.getByText('main reply')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0, { timeout: 30_000 })
})

test('no bubble stays Queued: Esc with three messages waiting settles every one', async ({ page }) => {
  test.setTimeout(90_000)
  await openBotChat(page, 'Bot 21')
  await say(page, 'mm stick go')
  await expect(box(page)).toHaveAttribute('aria-description', /Esc interrupts/)
  for (const t of ['mm s1', 'mm s2', 'mm s3']) await say(page, t)
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(3)
  await box(page).press('Escape')
  await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0, { timeout: 15_000 })
  await expect(user(page, 'mm s3')).toBeVisible()
})
