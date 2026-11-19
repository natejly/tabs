import { readFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// The tab's git header (#1072) asks for /git, which these stubbed sessions do not serve: that 404 is expected, whenever it lands.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

// The coding tab shows the rendered record only: events captured from a real structured Claude Code run (haiku, subscription login) are replayed into it.
// Owner message, separate assistant rows, Idle (not Starting) and the cost show; there is no Terminal button outside Dev mode.
const LIVE = JSON.parse(readFileSync(new URL('./fix-tab-rendered-sync.live.json', import.meta.url), 'utf8')) as { session: Record<string, unknown>; events: Record<string, unknown>[] }
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/tab-sync'

async function boot(page: any, env: any, dev: boolean) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, live, dev }: any) => {
    try { if (dev) localStorage.setItem('boathouse.dev', '1') } catch { /* private */ }
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', origin: 'agent', files: [], result: { at: now, base: 'origin/main' }, phase: 'running', control: { holder: 'owner', since: now }, ...live.session }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'idle', live: true, phase: 'running', files: [], filesCount: 0, costUsd: session.costUsd, turns: session.turns, startedAt: now - 60_000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'sync-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(live.events.map((e: any) => ({ ...e, ...(e.from === 'bot' ? { botId: agentId } : {}) })).filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (/\/api\/coding\/terminals/.test(p)) return json([])
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, live: LIVE, dev })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  await page.locator('.wg').filter({ hasText: String(LIVE.session.title) }).getByRole('button', { name: 'Open', exact: true }).click()
  return page.getByTestId('code-session')
}
const shot = (page: any, name: string, info: any) => page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` })

test('rendered only: owner row, separate replies, Idle chip, cost, no Terminal button', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, false)
  const scroll = tab.locator('.ct-scroll')
  await expect(scroll).toContainText('ping', { timeout: 15_000 })
  await expect(tab.locator('.ct-bubble')).toHaveCount(1) // the owner's second message; the Bot's brief is its own row
  await expect(tab.locator('.ct-botsent')).toHaveCount(1)
  await expect(tab.locator('.ct-text')).toHaveCount(2) // "pong" and "ping" are two messages, not "pongping"
  await expect(tab.locator('.ct-text').first()).toHaveText('pong')
  await expect(tab.locator('.ct-head')).toContainText('Idle')
  await expect(tab.locator('.ct-head')).not.toContainText('Starting')
  await expect(tab.locator('.ct-cost')).not.toHaveText('$0.00')
  await expect(tab.getByRole('button', { name: 'Terminal', exact: true })).toHaveCount(0)
  await expect(tab.getByRole('button', { name: 'Diff', exact: true })).toBeVisible()
  await page.waitForTimeout(500)
  await shot(page, 'tab-rendered-live', info)
})

test('Dev mode brings the Terminal button back', async ({ page, env }) => {
  test.setTimeout(90_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, false)
  await expect(tab.getByRole('button', { name: 'Diff', exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(tab.getByRole('button', { name: 'Terminal', exact: true })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+t') // the app's own Dev mode switch
  await expect(tab.getByRole('button', { name: 'Terminal', exact: true })).toBeVisible({ timeout: 15_000 })
})
