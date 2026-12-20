import { readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { devOn } from '../devMode'
import { openNewTab, openSessions } from '../stage'

// A queued message stays pinned below all live output until a turn takes it up, then sits where it was delivered.

async function stub(page: Page, agentId: string, state: 'running' | 'queued') {
  await page.addInitScript(({ agentId, state }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as unknown as { __push: (e: object) => void }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    // A real mid-turn log: a first task, replies and tools, an owner steer already taken up, and a tool still running.
    const all: Record<string, unknown>[] = [
      ev(1, { kind: 'status', state }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true }),
      ev(3, { kind: 'text', text: 'Reading the repo first.' }), ev(4, { kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/repo/a.ts' } }), ev(5, { kind: 'tool_result', toolUseId: 't1', tail: 'ok', isError: false }),
      ev(6, { kind: 'note', text: 'Owner: also use tabs', from: 'owner' }), ev(7, { kind: 'text', text: 'Using tabs from here on.' }),
      ev(8, { kind: 'tool_use', id: 't2', name: 'Bash', input: { command: 'pnpm build' } }),
    ]
    for (const e of JSON.parse(sessionStorage.getItem('g1all') ?? '[]')) all.push(e) // the "server" log survives a page reload
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const enc = new TextEncoder()
    w.__push = (e) => { all.push(e as Record<string, unknown>); sessionStorage.setItem('g1all', JSON.stringify(all.filter((x) => (x.seq as number) > 8))); ctl?.enqueue(enc.encode(`event: ev\ndata: ${JSON.stringify(e)}\n\n`)) }
    const session = () => ({ id: 'g1', agentId, repoId: 'r1', cwd: '/repo', title: 'Grey run', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b', state, live: state === 'running', phase: 'running', step: 'Working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, queued: all.some((e) => /\(queued\)/.test(String(e.text))) && !all.some((e) => e.kind === 'queue') ? 1 : 0 })
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/g1') return json(session())
      if (p === '/api/claude-code/sessions/g1/events/stream') return new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c } }), { headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/g1/events') return json(all.filter((e) => (e.seq as number) > Number(u.searchParams.get('after') ?? 0)))
      return orig(input, init)
    }
  }, { agentId, state })
}

async function openRun(page: Page, env: { throwaway: string }): Promise<Locator> {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="g1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  await expect(tab.getByText('Using tabs from here on.')).toBeVisible()
  return tab
}

const push = (page: Page, e: object) => page.evaluate((x) => (window as unknown as { __push(e: object): void }).__push(x), e)
const order = (tab: ReturnType<Page['locator']>) => tab.locator('.ct-bubble, .ct-text, .ct-line').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim().slice(0, 30)))

test.describe('Claude Code tab', () => {
  test.beforeEach(async ({ page, env }, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }); await stub(page, env.throwaway, 'running'); await page.reload() })

  test('queued messages stay last, in order, while output arrives; delivery moves each into place', async ({ page, env }) => {
    const tab = await openRun(page, env)
    const now = Date.now()
    await push(page, { seq: 9, at: now, kind: 'note', text: 'Owner (queued): Q1', from: 'owner' })
    await push(page, { seq: 10, at: now, kind: 'text', text: 'Fresh output A' })
    await push(page, { seq: 11, at: now, kind: 'note', text: 'Owner (queued): Q2', from: 'owner' })
    await push(page, { seq: 12, at: now, kind: 'text', text: 'Fresh output B' })
    await expect(tab.getByText('Fresh output B')).toBeVisible()
    const last = (await order(tab)).slice(-4)
    expect(last).toEqual(['Fresh output A', 'Fresh output B', 'Q1', 'Q2'])
    await expect(tab.locator('.ct-bubble.queued')).toHaveCount(2)
    // Q1 is taken up: it lands after the output so far, Q2 stays pinned at the bottom.
    await push(page, { seq: 13, at: now, kind: 'queue', count: 1, state: 'sent' })
    await push(page, { seq: 14, at: now, kind: 'text', text: 'Reply after Q1' })
    await expect(tab.getByText('Reply after Q1')).toBeVisible()
    expect((await order(tab)).slice(-4)).toEqual(['Fresh output B', 'Q1', 'Reply after Q1', 'Q2'])
    await expect(tab.locator('.ct-bubble.queued')).toHaveCount(1)
  })

  test('a message the server could not deliver stays last with its Retry while output arrives', async ({ page, env }) => {
    const tab = await openRun(page, env)
    const now = Date.now()
    await push(page, { seq: 9, at: now, kind: 'note', text: 'Owner (queued): Q1', from: 'owner' })
    await push(page, { seq: 10, at: now, kind: 'queue', count: 1, state: 'dropped' })
    await push(page, { seq: 11, at: now, kind: 'text', text: 'Output after the drop' })
    await expect(tab.getByText('Output after the drop')).toBeVisible()
    expect((await order(tab)).slice(-2)).toEqual(['Output after the drop', 'Q1'])
  })
})

test.describe('Bot chat', () => {
  let before = ''
  test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'qag-slow': { match: 'qag slow calendar', tool: 'calendar_list', input: {}, reply: 'qag slow reply finished', holdMs: 12_000 } }, null, 2)) })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

  test('a queued message stays below the live output until it is delivered', async ({ page }) => {
    test.setTimeout(120_000)
    await devOn(page) // Alt+Enter queues; Enter steers
    await openBotChat(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('qag slow calendar'); await box.press('Enter')
    await expect(page.locator('.presence')).toBeVisible() // a turn is running, so Alt+Enter really queues
    await box.fill('qag the queued one'); await box.press('Alt+Enter')
    const queued = page.locator(`${SHOWN_CHAT} .bubble.user.queued`, { hasText: 'qag the queued one' })
    await expect(queued).toBeVisible()
    // Nothing in the transcript column sits below the queued bubble.
    const below = () => queued.evaluate((el) => { const col = el.closest('.transcript-col')!; const r = el.getBoundingClientRect().bottom; return [...col.children].filter((c) => c.getBoundingClientRect().top >= r - 1 && c.getBoundingClientRect().height > 0 && !c.contains(el)).length })
    expect(await below()).toBe(0)
    await expect(page.getByText('qag slow reply finished')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0, { timeout: 60_000 })
    // Delivered: it sits after the reply that finished before it was taken up.
    const texts = await page.locator(`${SHOWN_CHAT} .transcript-col .bubble`).evaluateAll((els) => els.map((e) => e.textContent ?? ''))
    expect(texts.findIndex((t) => t.includes('qag the queued one'))).toBeGreaterThan(texts.findIndex((t) => t.includes('qag slow reply finished')))
  })
})
