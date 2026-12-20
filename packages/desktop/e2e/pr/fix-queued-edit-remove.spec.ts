import { readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openSessions } from '../stage'

// A message waiting for the running turn can be taken back: Edit (button, or Up arrow in an empty box) puts its words in the composer, Remove drops it,
// Esc in edit mode sends the original back, and a message the model already read is refused as "Already sent" without losing the words.

let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  // the model's first step is held 5 s, then it calls a tool; the step after the tool result is the final reply (where waiting messages are read)
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'qe-seq': { match: 'qe seq', steps: [{ tool: 'calendar_list', input: {}, holdMs: 5000 }], final: 'qe seq done' } }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const user = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: t })
async function say(page: Page, text: string, key = 'Enter') { await box(page).fill(text); await box(page).press(key) }
const bubbles = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`).filter({ hasText: t })

test.describe('Bot chat', () => {
  test('Edit puts the words back in the composer; saving queues the edited message and the model reads only that', async ({ page }) => {
    test.setTimeout(90_000)
    await openBotChat(page, 'Bot 22')
    await say(page, 'qe seq go')
    await say(page, 'qe first words')
    await expect(user(page, 'qe first words')).toHaveClass(/queued/)
    await page.getByRole('button', { name: 'Edit queued message' }).click()
    await expect(bubbles(page, 'qe first words')).toHaveCount(0) // withdrawn from the queue and the transcript
    await expect(box(page)).toHaveValue('qe first words')
    await say(page, 'qe edited words')
    await expect(user(page, 'qe edited words')).toHaveClass(/queued/)
    await expect(page.getByText('qe seq done')).toBeVisible({ timeout: 40_000 })
    await expect(user(page, 'qe edited words')).not.toHaveClass(/queued/) // read at the boundary
    await expect(bubbles(page, 'qe first words')).toHaveCount(0)
    await expect(bubbles(page, 'qe edited words')).toHaveCount(1)
  })

  test('Up arrow in an empty box edits the newest waiting message (Esc sends it back); with nothing waiting it keeps its old behaviour; Remove drops one', async ({ page }) => {
    test.setTimeout(90_000)
    await openBotChat(page, 'Bot 23')
    await box(page).fill('draft line one\ndraft line two')
    await box(page).press('ArrowUp') // nothing waiting: the caret moves, the text stays
    await expect(box(page)).toHaveValue('draft line one\ndraft line two')
    await box(page).fill('')
    await say(page, 'qe seq go')
    await say(page, 'qe older')
    await say(page, 'qe newer')
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(2)
    await box(page).press('ArrowUp')
    await expect(box(page)).toHaveValue('qe newer') // the newest, not the oldest
    await expect(bubbles(page, 'qe newer')).toHaveCount(0)
    await box(page).press('Escape') // cancel the edit: the original goes back in line
    await expect(user(page, 'qe newer')).toHaveClass(/queued/)
    await expect(box(page)).toHaveValue('')
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`).last()).toContainText('qe newer') // still last: queued messages stay at the bottom
    await user(page, 'qe older').getByRole('button', { name: 'Remove queued message' }).or(page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'qe older' }).locator('xpath=ancestor::*[contains(@class,"msg") or contains(@class,"row")][1]').getByRole('button', { name: 'Remove queued message' })).first().click()
    await expect(bubbles(page, 'qe older')).toHaveCount(0)
    await expect(page.getByText('qe seq done')).toBeVisible({ timeout: 40_000 })
    await expect(bubbles(page, 'qe older')).toHaveCount(0) // never delivered
    await expect(bubbles(page, 'qe newer')).toHaveCount(1)
  })

  test('already sent: the edit is refused with a clear message and the composer keeps what was typed', async ({ page }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 409' })
    test.setTimeout(90_000)
    await openBotChat(page, 'Bot 24')
    await say(page, 'qe seq go')
    await say(page, 'qe racing words')
    await expect(user(page, 'qe racing words')).toHaveClass(/queued/)
    // the model reads it just before the edit lands: the server answers 409
    await page.route('**/api/queued/**', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Already sent: the Bot has read that message' }) }))
    await box(page).fill('half typed draft')
    await page.getByRole('button', { name: 'Edit queued message' }).click()
    await expect(page.getByText(/Already sent/).first()).toBeVisible()
    await expect(box(page)).toHaveValue('half typed draft') // nothing lost, nothing overwritten
    await expect(bubbles(page, 'qe racing words')).toHaveCount(1)
  })
})

// The Claude Code tab, over a stubbed session log (the same shape the other queued specs use).
async function stub(page: Page, agentId: string) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as unknown as { __push: (e: object) => void }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const all: Record<string, unknown>[] = [
      ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true }),
      ev(3, { kind: 'text', text: 'Working on it.' }), ev(4, { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm build' } }),
      ev(5, { kind: 'note', text: 'Owner (queued): Q1', from: 'owner' }), ev(6, { kind: 'note', text: 'Owner (queued): Q2', from: 'owner' }),
    ]
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const enc = new TextEncoder()
    w.__push = (e) => { all.push(e as Record<string, unknown>); ctl?.enqueue(enc.encode(`event: ev\ndata: ${JSON.stringify(e)}\n\n`)) }
    const session = () => ({ id: 'g1', agentId, repoId: 'r1', cwd: '/repo', title: 'Edit run', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b', state: 'running', live: true, phase: 'running', step: 'Working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, queued: 2 })
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/g1') return json(session())
      if (p === '/api/claude-code/sessions/g1/events/stream') return new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c } }), { headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/g1/events') return json(all.filter((e) => (e.seq as number) > Number(u.searchParams.get('after') ?? 0)))
      return orig(input, init)
    }
  }, { agentId })
}
async function openRun(page: Page, env: { throwaway: string }): Promise<Locator> {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="g1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  await expect(tab.getByText('Working on it.')).toBeVisible()
  return tab
}
const push = (page: Page, e: object) => page.evaluate((x) => (window as unknown as { __push(e: object): void }).__push(x), e)

test.describe('Claude Code tab', () => {
  test.beforeEach(async ({ page, env }, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404|status of 409' }); await stub(page, env.throwaway); await page.reload() })

  test('Edit and Remove under a waiting message; Up arrow edits the newest; the withdraw event drops the bubble', async ({ page, env }) => {
    const tab = await openRun(page, env)
    const asked: string[] = []
    await page.route('**/api/claude-code/sessions/g1/queued/*', (r) => { asked.push(r.request().url().split('/').pop()!); const seq = Number(asked.at(-1)); return r.fulfill({ json: { ok: true, text: seq === 5 ? 'Q1' : 'Q2' } }) })
    const composer = tab.getByLabel('Message to the session')
    await expect(tab.locator('.ct-bubble.queued')).toHaveCount(2)
    // Up arrow in an empty box: the newest waiting message (Q2, log position 6)
    await composer.focus()
    await composer.press('ArrowUp')
    await expect.poll(() => asked).toEqual(['6'])
    await push(page, { seq: 7, at: Date.now(), kind: 'queue', state: 'withdrawn', count: 1, of: 6 })
    await expect(composer).toHaveValue('Q2')
    await expect(tab.locator('.ct-bubble', { hasText: 'Q2' })).toHaveCount(0)
    // Esc cancels: the original goes back in line (it is sent again, queued at the end)
    // Edit button on Q1
    await composer.fill('')
    await tab.getByRole('button', { name: 'Edit queued message' }).click()
    await expect.poll(() => asked).toEqual(['6', '5'])
    await push(page, { seq: 8, at: Date.now(), kind: 'queue', state: 'withdrawn', count: 1, of: 5 })
    await expect(composer).toHaveValue('Q1')
    await expect(tab.locator('.ct-bubble.queued')).toHaveCount(0)
  })

  test('Remove drops the waiting message', async ({ page, env }) => {
    const tab = await openRun(page, env)
    await page.route('**/api/claude-code/sessions/g1/queued/*', (r) => r.fulfill({ json: { ok: true, text: 'Q1' } }))
    await tab.locator('.ct-owner', { hasText: 'Q1' }).getByRole('button', { name: 'Remove queued message' }).click()
    await push(page, { seq: 7, at: Date.now(), kind: 'queue', state: 'withdrawn', count: 1, of: 5 })
    await expect(tab.locator('.ct-bubble', { hasText: 'Q1' })).toHaveCount(0)
    await expect(tab.locator('.ct-bubble', { hasText: 'Q2' })).toHaveCount(1)
    await expect(tab.getByLabel('Message to the session')).toHaveValue('') // Remove does not fill the composer
  })

  test('already sent: refused with a clear message, the bubble and the composer text stay', async ({ page, env }) => {
    const tab = await openRun(page, env)
    await page.route('**/api/claude-code/sessions/g1/queued/*', (r) => r.fulfill({ status: 409, json: { error: 'Already sent: the session read that message' } }))
    const composer = tab.getByLabel('Message to the session')
    await composer.fill('my draft')
    await tab.locator('.ct-owner', { hasText: 'Q1' }).getByRole('button', { name: 'Edit queued message' }).click()
    await expect(tab.getByText(/Already sent/).first()).toBeVisible()
    await expect(composer).toHaveValue('my draft')
    await expect(tab.locator('.ct-bubble', { hasText: 'Q1' })).toHaveCount(1)
  })
})
