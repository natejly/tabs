import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Claude Code's own session controls in the coding tab. The session and its routes are stubbed in the page (no real Claude Code runs); each control's request is recorded.
type Post = { path: string; body: unknown }
const posts = (page: import('@playwright/test').Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __posts: Post[] }).__posts.map((p) => `${p.path.split('/').pop()}:${JSON.stringify(p.body)}`))

test('the coding tab shows Claude Code\'s own surfaces, and its controls send what the owner picks', async ({ page, env }) => {
  await page.evaluate(({ agentId }) => {
    const w = window as unknown as { __posts: Post[] }
    w.__posts = []
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = {
      id: 's-cc', agentId, repoId: 'r1', cwd: '/repo', title: 'parity check', prompt: 'p', source: 'user', origin: 'user', bots: [], sdkSessionId: 'sdk-1', state: 'running', live: true, step: 'Thinking', phase: 'running',
      files: [], costUsd: 0.12, turns: 1, tokens: { input: 1000, output: 200, cacheRead: 9000, cacheWrite: 0 }, createdAt: now, startedAt: now,
      ccMode: 'plan', context: { pct: 42, tokens: 84000, max: 200000 }, rateLimit: { status: 'allowed_warning', kind: 'five_hour', utilization: 0.9 },
      tasks: [{ id: 't1', description: 'npm run dev', status: 'running', at: now }], statusLine: 'main · opus · $0.12',
      elicit: { id: 'e1', server: 'github', message: 'Which organization?', mode: 'form', fields: [{ name: 'org', label: 'Organization', type: 'string', required: true }] },
    }
    const caps = { models: [{ id: 'default', label: 'Default' }, { id: 'opus', label: 'Opus', efforts: ['low', 'high'] }], outputStyles: ['default', 'Explanatory'], mcp: [{ name: 'github', status: 'connected' }], commands: [], agents: [], from: 'session', at: now }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method !== 'GET' && path.startsWith('/api/claude-code/sessions/s-cc/')) {
        w.__posts.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
        return json(path.endsWith('/control') ? { ok: true, applied: 'now' } : path.endsWith('/bash') ? { ok: true, code: 0, output: 'hi' } : { ok: true })
      }
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-cc') return json(session)
      if (path === '/api/claude-code/sessions/s-cc/caps') return json(caps)
      if (path === '/api/claude-code/sessions/s-cc/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } }) // an open stream that sends nothing
      if (path === '/api/claude-code/sessions/s-cc/events') return json([])
      if (path === '/api/claude-code/sessions/s-cc/setup') return json({ memory: [], hooks: [], rules: [], agents: [], userLoaded: true })
      if (path.startsWith('/api/claude-code/sessions/s-cc/')) return json(null) // the Details panel's other reads: nothing to show for a stubbed session
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-cc"]').click()
  const tab = page.getByTestId('code-session')

  // what Claude Code reported, for the owner (no Dev mode)
  await expect(tab.getByTestId('ct-usage')).toHaveCount(0) // usage moved to Details
  await expect(tab.getByTestId('ct-statusline')).toContainText('main · opus')
  await expect(tab.getByTestId('ct-cc')).toHaveAttribute('data-mode', 'plan')

  // the controls menu: Mode → Normal goes to Claude Code as setPermissionMode
  await tab.getByTestId('ct-cc').click()
  await page.getByRole('menuitem', { name: /^Mode/ }).click() // opens its submenu
  await page.getByRole('menu', { name: /^Mode/ }).locator('[role^=menuitem]', { hasText: 'Normal' }).click() // checkable entries are menuitemradio/checkbox
  await expect.poll(() => posts(page)).toContain('control:{"op":"mode","value":"default"}')

  // a background task's Stop
  await expect(tab.getByTestId('ct-tasks')).toHaveCount(0) // no line under the transcript: the list is in Details
  const dt = page.getByTestId('ct-details-toggle')
  if ((await dt.getAttribute('aria-pressed')) !== 'true') await dt.click()
  await page.getByTestId('ct-task-stop').click()
  await expect.poll(() => posts(page)).toContain('control:{"op":"stopTask","value":"t1"}')

  // an MCP server's question, answered in the tab
  const card = tab.getByTestId('ct-elicit')
  await expect(card).toContainText('Which organization?')
  await card.getByRole('textbox').fill('acme')
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect.poll(() => posts(page)).toContain('elicit:{"id":"e1","action":"accept","content":{"org":"acme"}}')

  // bash mode: "!" runs the command instead of sending it
  const box = tab.getByRole('textbox', { name: 'Message to the session' })
  await box.fill('!echo hi')
  await box.press('Enter')
  await expect.poll(() => posts(page)).toContain('bash:{"command":"echo hi"}')
  await expect(tab.getByTestId('ct-git-line')).toContainText('exit 0')
})
