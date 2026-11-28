import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A session's terminal opens from the Sessions panel. Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page. The pty websocket is stubbed down so the view polls.
async function stub(page: import('@playwright/test').Page, agentId: string, sessionId: string, t: { live: boolean; interactive: boolean }) {
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true)) // the Terminal view is Dev mode only; the page reads it at load
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.evaluate(([id, sid, term]) => {
    const w = window as unknown as { __sent: string[] }
    w.__sent = []
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never // the pty stream is down: poll
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const state = term.live ? 'running' : 'stopped'
    const data = { sessionId: 's-tui', title: 'tui', repo: 'api', branch: 'cc/tui', state, live: term.live, phase: term.live ? 'running' : 'stopped', step: 'Editing', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: Date.now() - 60_000 }
    const session = { id: 's-tui', agentId: id, repoId: 'r1', cwd: '/repo', title: 'tui', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state, live: term.live, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000 }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${id}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'tui-1', agentId: id, sessionId: sid, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: term.live ? 'active' : 'done', fallback: 'Coding "tui"', data } }] })
      if (path === '/api/coding/terminals') return json([{ id: 's-tui', agentId: id, cli: 'Claude Code', title: 'tui', startedAt: 1, ...term }])
      if (path === '/api/coding/terminals/s-tui/term' || path === '/api/claude-code/sessions/s-tui/term') return json({ text: '\x1b[1mhello\x1b[0m\r\n', next: 15, reset: false, source: 'pty' })
      if (path === '/api/coding/terminals/s-tui/input') { w.__sent.push(typeof init?.body === 'string' ? init.body : ''); return json({ ok: true }) }
      if (path.startsWith('/api/coding/terminals/s-tui/')) return json({ ok: true })
      if (path === '/api/claude-code/sessions/s-tui/git') return json({ branch: 'cc/tui', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (path === '/api/claude-code/sessions/s-tui/checkpoints') return json({ turns: [], latest: null, redo: null })
      if (path === "/api/claude-code/sessions/s-tui/ports") return json({ ports: [] }) // the Details panel polls these: unstubbed they 404 into console errors
      if (path === "/api/claude-code/sessions/s-tui/lineage") return json({ items: [] })
      if (path === "/api/claude-code/sessions/s-tui/details") return json({ machine: "local", cwd: "/repo", editors: [], live: term.live, folderGone: false, branch: "cc/tui" })
      if (path === '/api/claude-code/sessions/s-tui/scripts') return json({ pm: 'pnpm', pmPath: null, scripts: [], baseKnown: true, changed: [] })
      if (path.endsWith('/events')) return json([]) // the session tab's transcript
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-tui') return json(session)
      return orig(input, init)
    }
  }, [agentId, sessionId, t] as const)
  await page.locator(`.rail-bot[data-id="${agentId}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-tui"]').click()
  await page.getByTestId('code-session').locator('.ct-head').click(); await page.keyboard.press('ControlOrMeta+Shift+KeyJ') // the Terminal button is gone (#1132): the Dev mode key opens it
}

const sessionOf = async (env: { url: string; token: string; throwaway: string }) =>
  ((await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; currentSessionId: string }[]).find((a) => a.id === env.throwaway)!.currentSessionId

test('a live interactive terminal renders xterm and takes typing', async ({ page, env }) => {
  await stub(page, env.throwaway, await sessionOf(env), { live: true, interactive: true })
  await expect(page.locator('[data-testid="code-term"] .xterm')).toBeVisible()
  const sent = () => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.join(''))
  // Co-input: the owner types at once, no take over first.
  await expect(page.getByTestId('code-session').getByRole('button', { name: 'Take over' })).toHaveCount(0)
  await page.getByTestId('code-term').click()
  await page.keyboard.type('q')
  await expect.poll(sent).toContain('q')
})

test('an ended terminal is read-only', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // the stubbed session has no live event stream on the server (#1172 live events)
  await stub(page, env.throwaway, await sessionOf(env), { live: false, interactive: true })
  await expect(page.locator('[data-testid="code-term"] .xterm')).toBeVisible()
  await page.getByTestId('code-term').click()
  await page.keyboard.type('q')
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)).toHaveLength(0)
})
