import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding Details panel shows the plan's usage bars (like /usage), not token counts or a "Near limit" sentence. STUBBED session, plan status and routes.
const SHOTS = '/tmp/claude-1001/usage-bars'
type Plan = { windows: { kind: string; status: string; percent?: number; label?: string; resetsAt?: number }[] }
const hours = (h: number) => Date.now() + h * 3_600_000

async function openDetails(page: import('@playwright/test').Page, env: { url: string; token: string; throwaway: string }, plan: Plan | null, rateLimit?: unknown) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, plan, rateLimit }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Plans background work', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'plans-background-work', state: 'running', live: true, step: 'Running tests', files: ['a.ts'], costUsd: 11.74, turns: 2, ccMode: 'acceptEdits', tokens: { input: 1200, output: 3300, cacheRead: 452000, cacheWrite: 37000 }, context: { pct: 19, tokens: 191125, max: 1000000 }, ...(rateLimit ? { rateLimit } : {}), createdAt: now - 200_000, result: { at: now, base: 'origin/main' } }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 200_000 }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-plan/status') return plan ? json({ state: 'signed_in', plan: 'max', enabled: true, prewarm: false, ...plan }) : json({ state: 'signed_out', enabled: false, prewarm: false })
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'dp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Plans background work"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json([])
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github', folderGone: false, branch: 'plans-background-work', changes: { add: 3, del: 2, files: 1, base: 'origin/main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [] })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: 'plans-background-work', branches: ['main'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: 'plans-background-work', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/caps') return json({ version: '2.1.0', tools: [], commands: [], agents: [], mcp: [], skills: [], plugins: [] })
      if (p === '/api/claude-code/sessions/s1/setup') return json({ memory: [], hooks: [], rules: [], agents: [], userLoaded: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, plan, rateLimit })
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
  return page.getByTestId('dp-usage')
}

const fill = async (bar: import('@playwright/test').Locator) => (await bar.locator('.plan-bar-fill').evaluate((e) => getComputedStyle(e).backgroundColor))

test.beforeEach(() => mkdirSync(SHOTS, { recursive: true }))

test('usage bars: 30% normal, 80% warning, 95% danger, with resets; no token counts or sentence', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const usage = await openDetails(page, env, { windows: [
    { kind: 'five_hour', status: 'allowed', percent: 30, resetsAt: hours(2) },
    { kind: 'seven_day', status: 'allowed_warning', percent: 80, resetsAt: hours(80) },
    { kind: 'model_scoped_0', status: 'allowed', percent: 95, label: 'Weekly Opus', resetsAt: hours(80) },
  ] }, { status: 'allowed_warning', kind: 'seven_day', resetsAt: hours(80) })
  const s = usage.getByTestId('plan-bar-five_hour'), w = usage.getByTestId('plan-bar-seven_day'), o = usage.getByTestId('plan-bar-model_scoped_0')
  await expect(s).toContainText('Current session')
  await expect(s).toContainText('30%')
  await expect(s).toContainText('Resets')
  await expect(w).toContainText('Weekly (all models)')
  await expect(o).toContainText('Weekly Opus')
  await expect(s).toHaveAttribute('data-tone', 'ok')
  await expect(w).toHaveAttribute('data-tone', 'warn')
  await expect(o).toHaveAttribute('data-tone', 'bad')
  await expect(w.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '80')
  const [a, b, c] = [await fill(s), await fill(w), await fill(o)]
  expect(new Set([a, b, c]).size).toBe(3)
  for (const t of ['cache read', 'cache write', ' in · ', 'Plan usage', 'Near limit']) await expect(usage).not.toContainText(t)
  await usage.scrollIntoViewIfNeeded()
  await usage.screenshot({ path: `${SHOTS}/bars-${info.project.name}.png` })
  await page.screenshot({ path: `${SHOTS}/page-${info.project.name}.png` })
})

test('usage bars: no number is an indeterminate bar with its status words, never a made-up percent', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const usage = await openDetails(page, env, { windows: [{ kind: 'seven_day', status: 'allowed_warning' }] }, { status: 'allowed_warning', kind: 'seven_day', resetsAt: hours(80) })
  const w = usage.getByTestId('plan-bar-seven_day')
  await expect(w).toContainText('Near limit')
  await expect(w).toContainText('Resets')
  await expect(w).toHaveAttribute('data-tone', 'unknown')
  await expect(w.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow', /.*/)
  await expect(w).not.toContainText('%')
  await usage.screenshot({ path: `${SHOTS}/unavailable-${info.project.name}.png` })
})

test('usage bars: a provider with no plan and no limit shows no bars', async ({ page, env }) => {
  test.setTimeout(90_000)
  const usage = await openDetails(page, env, null)
  await expect(usage).toBeVisible()
  await expect(usage.getByTestId('plan-bars')).toHaveCount(0)
})
