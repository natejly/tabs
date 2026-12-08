import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Esc interrupts a running turn from anywhere in the coding tab (transcript, header, nothing focused), but not while a menu is open, a field or the dock terminal has focus, or nothing runs. Stubbed sessions.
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
const interrupts = async (page: import('@playwright/test').Page) => (await calls(page)).filter((c) => c.path === '/interrupt').length

test.describe('Esc interrupts from anywhere in the coding tab', () => {
  test.beforeEach(async ({ page, env }) => { await stub(page, env.throwaway); await page.reload() })

  test('focus in the transcript, the header, or nowhere', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    await tab.getByText('first task').first().click() // focus lands in the transcript
    await page.keyboard.press('Escape')
    await expect.poll(() => interrupts(page)).toBe(1)
    await page.waitForTimeout(600) // the first stop settles (a second Esc during it is ignored on purpose)
    await tab.getByTestId('ct-title').focus()
    await page.keyboard.press('Escape')
    await expect.poll(() => interrupts(page)).toBe(2)
    await page.waitForTimeout(600)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Escape')
    await expect.poll(() => interrupts(page)).toBe(3)
  })

  test('an open menu closes first and keeps the turn', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    await tab.getByTestId('ct-model').click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(await interrupts(page)).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => interrupts(page)).toBe(1)
  })

  test('the rename field keeps Esc, and an idle session ignores it', async ({ page, env }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'r1')
    await tab.getByTestId('ct-title').click()
    await expect(tab.getByTestId('ct-rename-input')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(tab.getByTestId('ct-rename-input')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(await interrupts(page)).toBe(0)
    const idle = await open(page, env, 'i1')
    await idle.getByTestId('ct-title').focus()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    expect(await interrupts(page)).toBe(0)
  })
})
