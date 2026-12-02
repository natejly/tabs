import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Details panel Usage block and the collapsed More: STUBBED session and routes.
const SHOTS = '/tmp/feat-coding-details-usage'

test('details: Usage block with context breakdown and cost; More is collapsed until opened', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Plans background work', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'plans-background-work', state: 'running', live: true, step: 'Running tests', files: ['a.ts'], costUsd: 11.74, turns: 2, ccMode: 'acceptEdits', tokens: { input: 2500, output: 322623, cacheRead: 70852751, cacheWrite: 2358417 }, context: { pct: 19, tokens: 191125, max: 1000000, breakdown: [{ label: 'Messages', tokens: 150000 }, { label: 'System prompt', tokens: 8000 }, { label: 'System tools', tokens: 12000 }] }, rateLimit: { status: 'allowed_warning', kind: 'five_hour', resetsAt: now + 3_600_000 }, createdAt: now - 200_000, result: { at: now, base: 'origin/main' } }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 200_000 }
    const servers = [[4000, 'Tabs Helper'], [24287, 'python3.13'], [24289, 'python3.13'], [62404, 'Tabs Helper'], [62405, 'node']].map(([port, process], i) => ({ port, pid: 100 + i, process }))
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'dp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Plans background work"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json([])
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }, { id: 'finder', label: 'Finder' }], live: false, forge: 'github', folderGone: false, branch: 'plans-background-work', changes: { add: 31, del: 32, files: 3, base: 'origin/main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: servers })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, agentId, title: `Earlier agent ${n}`, relation: 'Continued from' })) })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: 'plans-background-work', branches: ['main', 'plans-background-work'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: 'plans-background-work', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/caps') return json({ version: '2.1.0', tools: ['Bash', 'Read'], commands: [], agents: [], mcp: [], skills: [], plugins: [] })
      if (p === '/api/claude-code/sessions/s1/setup') return json({ memory: [], hooks: [], rules: [], agents: [], userLoaded: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const panel = page.getByTestId('code-details')
  if (!(await panel.isVisible())) await tab.getByTestId('ct-details-toggle').click()
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('dp-branch')).toContainText('plans-background-work')
  const usage = page.getByTestId('dp-usage')
  await expect(usage).toContainText('19% \u00b7 191k / 1M')
  await expect(usage.getByRole('progressbar', { name: 'Context used' })).toHaveAttribute('aria-valuenow', '19')
  await expect(usage).toContainText('Messages')
  await expect(usage).toContainText('150k')
  await expect(page.getByTestId('dp-usage-cost')).toContainText('$11.74')
  await expect(page.getByTestId('dp-usage-tokens')).toContainText('2.5k in \u00b7 323k out \u00b7 70.9M cache read \u00b7 2.4M cache write')
  await expect(page.getByTestId('dp-usage-limit')).toContainText('Near limit')
  // Usage sits below the branch rows
  const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y
  expect(await y('dp-usage')).toBeGreaterThan(await y('dp-changes'))
  // More is collapsed by default
  const more = page.getByTestId('dp-more')
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).not.toContainText('Output style')
  await expect(page.getByTestId('dp-cc-mode')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/collapsed-${info.project.name}.png` })
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('dp-cc-mode')).toContainText('Accept edits')
  await expect(page.getByTestId('dp-cc-tools')).toBeVisible()
  await expect(page.getByTestId('dp-cc-facts')).not.toContainText('cache read')
  await page.screenshot({ path: `${SHOTS}/expanded-${info.project.name}.png` })
})
