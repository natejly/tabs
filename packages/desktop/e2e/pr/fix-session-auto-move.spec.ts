import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A session this server drives on another computer's daemon: the tab offers the one-time yes ("link <computer>") once, and after it the move is automatic.
// The session and machine routes are STUBBED (no second computer here); the real ordering is covered by the server integration tests.
const stub = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const w = window as unknown as { __confirm: string[] }
  w.__confirm = []
  const machines = (asked: boolean) => ({ defaultId: 'srv', machines: [{ id: 'srv', label: 'computer-one', platform: 'linux', online: true, server: true, canRun: true }, { id: 'm1', label: 'computer-two', platform: 'darwin', online: true, server: false, canRun: true, ...(asked ? { linkAsk: true } : {}) }] })
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Remote work', prompt: 'p', source: 'agent', engine: 'claude-code', machineId: 'm1', machineLabel: 'computer-two', state: 'idle', live: false, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 100_000 }
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === '/api/claude-code/machines') return json(machines(w.__confirm.length === 0))
    if (p === '/api/claude-code/machines/m1/confirm-link') { w.__confirm.push(p); return json(machines(false)) }
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json([])
    return orig(input, init)
  }
}, { agentId, sessionId })

test('session on another computer: one confirmation to link it, no pause banner', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const ok = tab.getByTestId('ct-link-ok')
  await expect(ok).toHaveText('Link')
  await expect(ok).toHaveAttribute('title', /link computer-two/)
  await expect(tab).not.toContainText('pauses while')
  await ok.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __confirm: string[] }).__confirm.length)).toBe(1)
  await expect(ok).toHaveCount(0) // asked once
})
