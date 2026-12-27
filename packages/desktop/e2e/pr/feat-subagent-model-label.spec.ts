import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Each subagent's model beside its name: reported by its own messages, else the Agent call's `model`, else the main session's (inherited).
// Stubbed session (events as the server would log them). SHOT_DIR, when set, receives light/dark screenshots named by the project.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
async function boot(page: any, env: any, o: { events: Ev[]; state?: 'running' | 'waiting' | 'idle' }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const state = o.state ?? 'idle'
    const ev = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = state === 'waiting' ? { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build', detail: 'In /repo\nrm -rf node_modules && pnpm install --frozen-lockfile && pnpm build' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', branch: 'cc/add-greeting-helper', state, live: state !== 'idle', step: state === 'running' ? 'Running tests' : undefined, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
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
const shot = async (page: any, name: string, info: any) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }

const task = (id: string, sub: string, d: string, model?: string): Ev => ({ kind: 'tool_use', id, name: 'Task', input: { subagent_type: sub, description: d, prompt: `Do: ${d}`, ...(model ? { model } : {}) } })
const kid = (id: string, parent: string, sub: string, model: string | undefined, input: Record<string, unknown>): Ev[] => [{ kind: 'tool_use', id, name: 'Read', input, agent: sub, parent, ...(model ? { model } : {}) }, { kind: 'tool_result', toolUseId: id, tail: '', isError: false }]

test('two subagents on different models, a provisional label, an inherited one, in the card and its body', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const events: Ev[] = [
    { kind: 'note', text: 'Owner: review and summarise in parallel', from: 'owner', first: true },
    { kind: 'text', text: 'Sending three helpers out.' },
    task('A', 'reviewer', 'Review the diff model', 'opus'), task('B', 'researcher', 'Research the approval card'), task('C', 'summarizer', 'Summarise the log', 'haiku'),
    ...kid('a1', 'A', 'reviewer', 'claude-sonnet-5-5', { file_path: '/repo/a.ts' }), // reported: replaces the call's provisional "opus"
    ...kid('b1', 'B', 'researcher', 'claude-haiku-5-5', { file_path: '/repo/b.ts' }),
  ]
  const tab = await boot(page, env, { events, state: 'running' })
  const scroll = tab.locator('.ct-scroll')
  const group = scroll.getByTestId('tl-agentgroup')
  await group.locator('.tl-agent-head').click()
  const card = (t: string) => scroll.getByTestId('tl-agent').filter({ hasText: t })
  await expect(card('Review the diff model').getByTestId('tl-agent-model')).toHaveText('Sonnet 5.5')
  await expect(card('Review the diff model').getByTestId('tl-agent-model')).toHaveAttribute('data-source', 'reported')
  await expect(card('Research the approval card').getByTestId('tl-agent-model')).toHaveText('Haiku 5.5')
  await expect(card('Summarise the log').getByTestId('tl-agent-model')).toHaveText('Haiku 5.5') // provisional, from the call; the alias is pinned by the Haiku another subagent reported
  await expect(card('Summarise the log').getByTestId('tl-agent-model')).toHaveAttribute('data-source', 'input')
  await card('Review the diff model').locator('.tl-agent-head').click({ modifiers: ['ControlOrMeta'] })
  await expect(card('Review the diff model').locator('.tl-agent-body')).toBeVisible()
  await expect(card('Review the diff model').locator('.tl-agent-body').getByTestId('tl-agent-model')).toHaveCount(0) // the row already says it
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/models-${info.project.name}.png` })
})

test('a subagent that names no model is labelled as the main session\'s', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [{ kind: 'note', text: 'go', from: 'owner', first: true }, task('A', 'reviewer', 'Review the diff model'), ...kid('a1', 'A', 'reviewer', undefined, { file_path: '/repo/a.ts' })], state: 'running' })
  const m = tab.locator('.ct-scroll').getByTestId('tl-agent').getByTestId('tl-agent-model')
  await expect(m).toHaveAttribute('data-source', 'inherited', { timeout: 15_000 })
  await expect(m).toContainText('(inherited)')
})

test('Details of the waiting row names the model each background subagent runs on', async ({ page, env }) => {
  test.setTimeout(90_000)
  const launched = (id: string): Ev => ({ kind: 'tool_result', toolUseId: id, tail: 'Async agent launched successfully.\nagentId: x', isError: false })
  const tab = await boot(page, env, { events: [{ kind: 'note', text: 'go', from: 'owner', first: true }, task('A', 'reviewer', 'Review the diff model', 'opus'), launched('A'), task('B', 'researcher', 'Research the approval card'), launched('B'), ...kid('a1', 'A', 'reviewer', 'claude-sonnet-5-5', { file_path: '/repo/a.ts' })], state: 'running' })
  await tab.getByTestId('bgwork-details').click({ timeout: 15_000 })
  const item = (n: string) => page.getByTestId('bgwork-item').filter({ hasText: n })
  await expect(item('Review the diff model')).toContainText('Sonnet 5.5')
  await expect(item('Research the approval card')).toContainText('(inherited)')
})
