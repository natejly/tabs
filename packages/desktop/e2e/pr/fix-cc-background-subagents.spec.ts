import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Background subagents (run_in_background is the default; the Agent result is only "Async agent launched") stay live in the tab: cards, the "Waiting on ..." row, then done on task_end.
// Event shapes are trimmed from a recorded session. The turn is over and the session process still open.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const LAUNCHED = 'Async agent launched successfully. (This tool result is internal metadata)\nagentId: ab3f5b0a751534c95\nThe agent is working in the background.'
const agent = (id: string, d: string): Ev[] => [{ kind: 'tool_use', id, name: 'Agent', input: { description: d, model: 'sonnet', prompt: `Do: ${d}` } }, { kind: 'note', text: `Task started: ${d}` }, { kind: 'tool_result', toolUseId: id, tail: LAUNCHED, isError: false }]
const events: Ev[] = [
  { kind: 'note', text: 'Owner: run both in the background', from: 'owner', first: true },
  ...agent('A', 'Fix context ring UI'), ...agent('B', 'Pin queued messages at bottom'),
  { kind: 'text', text: 'Both are running; I will report when they finish.' },
  { kind: 'result', costUsd: 0.4, turns: 1, durationMs: 83_000, subtype: 'success' },
]

async function boot(page: any, env: any, o: { events: Ev[]; state?: 'running' | 'waiting' | 'idle' | 'open' }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const open = o.state === 'open'; const state = open ? 'idle' : o.state ?? 'idle'
    const ev: any[] = (window as any).__ev = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = state === 'waiting' ? { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build', detail: 'In /repo\nrm -rf node_modules && pnpm install --frozen-lockfile && pnpm build' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state, live: open || state !== 'idle', step: state === 'running' ? 'Running tests' : undefined, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: state === 'waiting' ? 'waiting' : 'running', live: true, phase: state === 'waiting' ? 'needs_you' : 'running', // the chat card is the way in; the tab's own session record below carries the real state
     step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 60_000, ...(waiting ? { waiting } : {}) }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: o.chat ? [{ seq: 1, updatedSeq: 1, entryId: 'ap-1', agentId, sessionId, createdAt: now, body: o.chat }] : [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval') return json({ kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Run a command', detail: waiting?.detail, command: waiting?.command, status: 'pending', actionHash: 'a'.repeat(64), remember: 'Always allow for this session' })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  if (o.chat) return page.locator('.chat-stage')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}

test('two background agents show live after the turn ends, one finishes, the row follows', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events, state: 'open' })
  const scroll = tab.locator('.ct-scroll')
  const row = tab.getByTestId('bgwork-row')
  await expect(row).toContainText('Waiting on 2 subagents', { timeout: 15_000 })
  const group = scroll.getByTestId('tl-agentgroup')
  await expect(group).toContainText('2 working')
  await expect(group.locator('.tl-agent-time')).toBeVisible() // a running clock
  await row.getByTestId('bgwork-details').click()
  await page.getByTestId('bgwork-item').filter({ hasText: 'Fix context ring UI' }).getByTestId('bgwork-show').click() // scrolls to the card, opening the group it sits in
  await expect(group.getByTestId('tl-agent')).toHaveCount(2)
  await expect(group.getByTestId('tl-agent').first()).toContainText('Fix context ring UI')
  // Agent A's task notification arrives.
  await page.evaluate(() => { const ev = (window as any).__ev; const n = ev.length; ev.push({ seq: n + 1, at: Date.now(), kind: 'task_end', toolUseId: 'A', status: 'completed', summary: 'Ring fixed and tested.' }) })
  await expect(row).toContainText('Waiting on 1 subagent', { timeout: 20_000 })
  await expect(group).toContainText('1 working')
  await expect(group).toContainText('1 done')
  await expect(group.getByTestId('tl-agent').first()).toContainText('Ring fixed and tested.')
  await page.evaluate(() => { const ev = (window as any).__ev; ev.push({ seq: ev.length + 1, at: Date.now(), kind: 'task_end', toolUseId: 'B', status: 'failed', summary: 'Build broke.' }) })
  await expect(row).toHaveCount(0, { timeout: 20_000 })
  await scroll.getByRole('button', { name: /^Worked for/ }).click() // nothing of the turn runs any more, so its cards are behind its fold
  await expect(group).toContainText('1 failed')
})
