import { expect, test } from '../fixtures'

// A Claude Code session the Bot delegated to is not the Bot working, and it is not a chat card.
// Transcript, tasks and sessions are STUBBED at fetch (no real claude): the stub is inert unless a test sets localStorage.
const NOW = () => Date.now()

test('a running delegated session: no inline session card, and the Bot is not shown working', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const data = { sessionId: 's-del', title: 'hello', repo: 'app', state: 'running', live: true, phase: 'running', step: 'Reading', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: NOW() - 60_000 }
  const entries = [{ seq: 1, updatedSeq: 1, entryId: 'del-1', agentId: env.throwaway, sessionId, createdAt: NOW(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "hello"', data } }]
  const session = { id: 's-del', agentId: env.throwaway, repoId: 'r1', cwd: '/repo', title: 'hello', prompt: 'p', source: 'agent', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: NOW() - 60_000 }
  const task = { id: 't-del', agentId: env.throwaway, sessionId, kind: 'cli', title: 'hello', status: 'running', startedAt: NOW() - 60_000 }
  await page.addInitScript(() => {
    let raw: string | null = null
    try { raw = localStorage.getItem('e2e.delegated') } catch { /* */ }
    if (!raw) return
    const sc = JSON.parse(raw) as { agentId: string; entries: unknown[]; sessions: unknown[]; tasks: unknown[] }
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url, location.href).pathname
      if (p === `/api/agents/${sc.agentId}/transcript`) return json({ entries: sc.entries })
      if (p === '/api/tasks') return json(sc.tasks)
      if (p === '/api/claude-code/sessions') return json(sc.sessions)
      if (p === '/api/coding/terminals') return json([])
      return orig(input, init)
    }
  })
  await page.evaluate((v) => localStorage.setItem('e2e.delegated', JSON.stringify(v)), { agentId: env.throwaway, entries, sessions: [session], tasks: [task] })
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${env.throwaway}"]`).click()
    await page.waitForTimeout(2500) // let the transcript and tasks land
    await expect(page.locator(`.transcript[data-agent="${env.throwaway}"] .wg`)).toHaveCount(0) // (a) no inline session card in this Bot's chat (other cards on the page, a morning or Connect card, are not it)
    await expect(page.getByRole('textbox', { name: 'Tell it something' })).toHaveCount(0)
    await expect(page.locator('.activity-line')).toHaveCount(0) // (b) no status line / "Working in the background"
  } finally {
    await page.evaluate(() => localStorage.removeItem('e2e.delegated')).catch(() => {})
  }
})
