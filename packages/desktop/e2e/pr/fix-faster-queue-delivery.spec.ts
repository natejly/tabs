import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Follow-up keys in the Claude Code composer (stubbed sessions): Enter is the default follow-up (the engine's own queue), ⌘/Ctrl+Enter the other one (held until the turn ends), Esc interrupts.
// The queue's delivery itself (a `next` message into the CLI's queue, echoed when taken) is covered by the server's queuenext.test.ts and a real-CLI run (see the PR).
async function stub(page: import('@playwright/test').Page, agentId: string) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const calls: { path: string; body: unknown }[] = []
    ;(window as unknown as { __calls: typeof calls }).__calls = calls
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'b', costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: 0, engine: 'claude-code' }
    const sessions: Record<string, unknown> = {
      r1: { ...base, id: 'r1', title: 'Running run', state: 'running', live: true, phase: 'running', step: 'Thinking', queued: 0 },
      q1: { ...base, id: 'q1', title: 'Queued run', state: 'running', live: true, phase: 'running', step: 'Thinking', queued: 1 },
      i1: { ...base, id: 'i1', title: 'Idle run', state: 'idle', live: true, phase: 'idle', queued: 0 },
    }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const head = [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true })]
    const events: Record<string, unknown[]> = {
      r1: head,
      q1: [...head, ev(3, { kind: 'note', text: 'Owner (queued): also add a README', from: 'owner' })],
      i1: [ev(1, { kind: 'status', state: 'idle' }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true })],
    }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/sessions') return json(Object.values(sessions))
      const m = /^\/api\/claude-code\/sessions\/(r1|q1|i1)(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[2] ?? ''
        if (rest === '') return json(sessions[m[1]!])
        if (rest === '/events') return json(events[m[1]!])
        if (init?.method === 'POST' && ['/send', '/send-held', '/interrupt'].includes(rest)) {
          calls.push({ path: rest, body: init.body ? JSON.parse(String(init.body)) : null })
          return json(rest === '/send' ? { ok: true, queued: false } : rest === '/send-held' ? { ok: true, sent: true } : { ok: true })
        }
      }
      return orig(input, init)
    }
  }, { agentId })
}

async function open(page: import('@playwright/test').Page, env: { throwaway: string }, id: string) {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  return tab
}
const calls = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { __calls: { path: string; body: unknown }[] }).__calls)

test.describe('Claude Code composer steering keys', () => {
  test.beforeEach(async ({ page, env }) => { await stub(page, env.throwaway); await page.reload() })

  test('text plus Ctrl+Enter while running holds it for after the turn', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    const box = tab.getByLabel('Message to the session')
    await expect(box).toHaveAttribute('placeholder', 'Message Claude Code') // which key does what is in the tips of the send and stop buttons
    await box.fill('once that is done, do this')
    await box.press('ControlOrMeta+Enter')
    await expect.poll(async () => (await calls(page)).filter((c) => c.path === '/send').length).toBe(1)
    expect((await calls(page)).find((c) => c.path === '/send')!.body).toMatchObject({ text: 'once that is done, do this', hold: true })
  })

  test('plain Enter while running sends it as a queued message, not a steer', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    const box = tab.getByLabel('Message to the session')
    await box.fill('also add a README')
    await box.press('Enter')
    await expect.poll(async () => (await calls(page)).filter((c) => c.path === '/send').length).toBe(1)
    expect(((await calls(page)).find((c) => c.path === '/send')!.body as { steer?: boolean }).steer).toBeUndefined()
  })

  test('empty box plus Ctrl+Enter with messages queued does what Send now does', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'q1')
    await expect(tab.getByTestId('ct-send-now')).toBeVisible()
    const box = tab.getByLabel('Message to the session')
    await box.focus()
    await box.press('ControlOrMeta+Enter')
    await expect.poll(async () => (await calls(page)).filter((c) => c.path === '/send-held').length).toBe(1)
    expect((await calls(page)).filter((c) => c.path === '/send')).toHaveLength(0)
  })

  test('empty box plus Ctrl+Enter while idle does nothing', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'i1')
    const box = tab.getByLabel('Message to the session')
    await box.focus()
    await box.press('ControlOrMeta+Enter')
    await page.waitForTimeout(300)
    expect(await calls(page)).toHaveLength(0)
  })

  test('Esc interrupts a running turn but closes the @ list first', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    const box = tab.getByLabel('Message to the session')
    await box.fill('/')
    await expect(tab.getByTestId('ct-slash')).toBeVisible()
    await box.press('Escape')
    await expect(tab.getByTestId('ct-slash')).toHaveCount(0)
    expect((await calls(page)).filter((c) => c.path === '/interrupt')).toHaveLength(0)
    await box.press('Escape')
    await expect.poll(async () => (await calls(page)).filter((c) => c.path === '/interrupt').length).toBe(1)
  })
})
