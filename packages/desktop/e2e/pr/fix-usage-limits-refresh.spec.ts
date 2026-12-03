import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Plan usage bars stay current (Claude) and appear for Codex sessions: STUBBED session and status routes.
async function open(page: import('@playwright/test').Page, env: { url: string; token: string; throwaway: string }, engine: 'claude-code' | 'codex') {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, engine }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as unknown as { __flip: () => void }
    let flipped = false
    w.__flip = () => { flipped = true }
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Usage', prompt: 'p', source: 'agent', engine, model: 'm', branch: 'b', state: 'running', live: true, step: 'x', files: [], costUsd: flipped ? 2 : 1, turns: flipped ? 3 : 2, tokens: { input: 1, output: flipped ? 20 : 10, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000 })
    const pct = () => (flipped ? 55 : 10)
    const data = { sessionId: 's1', title: 'Usage', repo: 'repo', branch: 'b', state: 'running', live: true, phase: 'running', step: 'x', files: [], filesCount: 0, costUsd: 1, turns: 2, startedAt: now - 200_000 }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'dp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Usage"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json([])
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'M', cwd: '/repo', editors: [], live: false, forge: 'github', folderGone: false, branch: 'b', changes: { add: 0, del: 0, files: 0, base: 'origin/main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [] })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: 'b', branches: ['b'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: 'b', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/caps') return json({ version: '2.1.0', tools: [], commands: [], agents: [], mcp: [], skills: [], plugins: [] })
      if (p === '/api/claude-code/sessions/s1/setup') return json({ memory: [], hooks: [], rules: [], agents: [], userLoaded: true })
      if (p === '/api/claude-plan/status') return json({ state: 'signed_in', plan: 'max', enabled: true, prewarm: false, windows: [{ kind: 'five_hour', status: 'allowed', percent: pct(), resetsAt: now + 3_600_000 }] })
      if (p === '/api/codex/status') return json({ state: 'ready', enabled: true, models: [], auth: 'chatgpt', plan: 'plus', windows: [{ kind: 'primary', label: '5-hour', percent: pct(), resetsAt: now + 3_600_000 }, { kind: 'secondary', label: 'Weekly', percent: 16, resetsAt: now + 86_400_000 }] })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, engine })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  if (!(await page.getByTestId('code-details').isVisible())) await tab.getByTestId('ct-details-toggle').click()
  await expect(page.getByTestId('code-details')).toBeVisible()
}

test('claude session: the plan bar follows new usage without reopening the panel', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  await open(page, env, 'claude-code')
  await expect(page.getByTestId('dp-usage').getByTestId('plan-bar-five_hour')).toContainText('10%')
  await page.evaluate(() => (window as unknown as { __flip: () => void }).__flip())
  await expect(page.getByTestId('dp-usage').getByTestId('plan-bar-five_hour')).toContainText('55%', { timeout: 30_000 })
})

test('codex session: the ChatGPT plan windows show in Details and follow new usage', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  await open(page, env, 'codex')
  const usage = page.getByTestId('dp-usage')
  await expect(usage.getByTestId('plan-bar-primary')).toContainText('5-hour')
  await expect(usage.getByTestId('plan-bar-primary')).toContainText('10%')
  await expect(usage.getByTestId('plan-bar-secondary')).toContainText('Weekly')
  await page.evaluate(() => (window as unknown as { __flip: () => void }).__flip())
  await expect(usage.getByTestId('plan-bar-primary')).toContainText('55%', { timeout: 30_000 })
})
