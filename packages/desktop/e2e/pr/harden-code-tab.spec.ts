import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The tab's git header (#1072) asks for /git, which these stubbed sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

// Hardening: the code tab keeps working when its pty socket never opens, and a slow scrollback poll never lands the same page twice; closing the tab stops polling and disposes xterm.
test('code tab: a hung pty socket falls back to polling once per page, and closing the tab stops it', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true)) // the Terminal view is Dev mode only; the page reads it at load
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.evaluate(({ agentId, sessionId }) => {
    window.WebSocket = class { onerror?: () => void; onopen?: () => void; constructor() { /* never opens, never errors */ } close() {} } as never
    const w = window as unknown as { __polls: number }
    w.__polls = 0
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const data = { sessionId: 's-live', title: 'refactor', repo: 'api', branch: 'cc/live', state: 'running', live: true, phase: 'running', step: 'Editing', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: Date.now() - 60_000 }
    const session = { id: 's-live', agentId, repoId: 'r1', cwd: '/repo', title: 'refactor', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'running', live: true, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000 }
    const text = 'UNIQUE-MARKER\r\n'
    // A server slower than the 400 ms poll interval, and honest about the offset: a second pull that did not wait would read offset 0 again.
    const term = async (u: URL) => { w.__polls++; await new Promise((r) => setTimeout(r, 900)); const after = Number(u.searchParams.get('after') ?? 0); return json({ text: after >= text.length ? '' : text.slice(after), next: text.length, reset: false, source: 'pty' }) }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'live-1', agentId, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "refactor"', data } }] })
      if (u.pathname === '/api/coding/terminals') return json([{ id: 's-live', agentId, cli: 'Claude Code', title: 'refactor', startedAt: 1, live: true, interactive: true }])
      if (u.pathname.endsWith('/s-live/term')) return term(u)
      if (u.pathname.endsWith('/events')) return json([]) // the session tab's transcript
      if (u.pathname.endsWith('/s-live/shells')) return json([]) // the Terminal view lists the owner's own shells and scripts (a stubbed session is unknown to the real routes)
      if (u.pathname.endsWith('/s-live/scripts')) return json({ pm: 'npm', scripts: [] })
      if (u.pathname.endsWith('/resize')) return json({ ok: true }) // the Terminal view sizes the pty as it mounts
      if (u.pathname === '/api/claude-code/sessions') return json([session])
      if (u.pathname === '/api/claude-code/sessions/s-live') return json(session)
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-live"]').click()
  await expect(page.getByTestId('code-session')).toBeVisible()
  await page.getByTestId('code-session').locator('.ct-head').click(); await page.keyboard.press('ControlOrMeta+Shift+KeyJ') // the Terminal button is gone (#1132): the Dev mode key opens it
  const tab = page.locator('.stage-item[data-kind="codeview"]:not(.kept)')
  await expect(tab.getByTestId('code-term-view')).toBeVisible()
  await expect.poll(() => tab.locator('.xterm-rows').innerText(), { timeout: 20_000 }).toContain('UNIQUE-MARKER') // after the 5 s socket timeout
  await page.waitForTimeout(2500)
  const text = await tab.locator('.xterm-rows').innerText()
  expect(text.split('UNIQUE-MARKER').length - 1).toBe(1)

  await page.getByRole('button', { name: /^Close tab refactor/ }).click() // the session tab
  await page.getByRole('button', { name: /^Close tab Terminal/ }).click() // the Terminal view is a Stage item of its own now
  await expect(page.locator('.xterm')).toHaveCount(0)
  const polls = () => page.evaluate(() => (window as unknown as { __polls: number }).__polls)
  const at = await polls()
  await page.waitForTimeout(2000)
  expect(await polls()).toBeLessThanOrEqual(at + 1) // one pull may have been in flight when the tab closed
})
