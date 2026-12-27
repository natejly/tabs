import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding tab's checklist through a whole piece of work, in a STUBBED session whose event log grows by stage (localStorage `__stage`, so it survives a reload):
// 0 three tasks created, 1 the first started, 2 a command passed, the first done and the second started, 3 the turn failed, 4 a retry finished the second,
// 5 the owner has the session open now and its turn ended with the third in progress (it stays live, and the server's phase for a live session is 'running'), 6 its next turn failed (live as well),
// 7 the first was deleted, the conversation cleared, and two tasks of the next one made (their numbers start again).
async function boot(page: any, env: any) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const stage = () => Number(localStorage.getItem('__stage') ?? 0)
    const use = (id: string, name: string, input: unknown) => ({ kind: 'tool_use', id, name, input })
    const res = (toolUseId: string, tail: string) => ({ kind: 'tool_result', toolUseId, tail, isError: false })
    const steps: any[][] = [
      [{ kind: 'status', state: 'running' }, { kind: 'text', text: 'Three things to do.' },
        use('c1', 'TaskCreate', { subject: 'Read the code', activeForm: 'Reading the code' }), res('c1', 'Task #1 created successfully: Read the code'),
        use('c2', 'TaskCreate', { subject: 'Write the fix', activeForm: 'Writing the fix' }), res('c2', 'Task #2 created successfully: Write the fix'),
        use('c3', 'TaskCreate', { subject: 'Run the tests', activeForm: 'Running the tests' }), res('c3', 'Task #3 created successfully: Run the tests')],
      [use('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), res('u1', 'Updated task #1 status')],
      [use('b1', 'Bash', { command: 'pnpm test' }), res('b1', 'all tests passed'), use('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u2', 'Updated task #1 status'), use('u3', 'TaskUpdate', { taskId: '2', status: 'in_progress' }), res('u3', 'Updated task #2 status')],
      [{ kind: 'result', failed: true }, { kind: 'status', state: 'failed' }],
      [{ kind: 'note', text: 'Owner: continue', from: 'owner' }, { kind: 'status', state: 'running' }, use('u4', 'TaskUpdate', { taskId: '2', status: 'completed' }), res('u4', 'Updated task #2 status'), use('u5', 'TaskUpdate', { taskId: '3', status: 'in_progress' }), res('u5', 'Updated task #3 status')],
      [{ kind: 'text', text: 'Shall I run them all?' }, { kind: 'result' }, { kind: 'status', state: 'idle' }],
      [{ kind: 'note', text: 'Owner: yes', from: 'owner' }, { kind: 'status', state: 'running' }, { kind: 'result', failed: true }, { kind: 'status', state: 'idle' }],
      [{ kind: 'note', text: 'Owner: leave it', from: 'owner' }, { kind: 'status', state: 'running' }, use('u6', 'TaskUpdate', { taskId: '1', status: 'deleted' }), res('u6', 'Updated task #1 deleted'), { kind: 'note', text: 'Context cleared. The next message starts a fresh conversation in this same session.' },
        use('n1', 'TaskCreate', { subject: 'Read the next issue', activeForm: 'Reading the next issue' }), res('n1', 'Task #1 created successfully: Read the next issue'),
        use('n2', 'TaskCreate', { subject: 'Answer it' }), res('n2', 'Task #2 created successfully: Answer it'), use('u7', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), res('u7', 'Updated task #1 status')],
    ]
    const events = () => steps.slice(0, stage() + 1).flat().map((e: any, i: number) => ({ seq: i + 1, at: now - (200 - i) * 1000, ...e }))
    const failed = () => stage() === 3 // closed by its failure, as a session a Bot started is
    const between = () => stage() === 5 || stage() === 6
    const session = () => ({
      id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Fix the greeting', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/fix-greeting',
      state: failed() ? 'failed' : between() ? 'idle' : 'running', live: !failed(), phase: failed() ? 'failed' : 'running', ...(between() ? {} : { step: 'Working' }), files: ['src/greeting.ts'], costUsd: 0.42, turns: 1 + stage(), tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      createdAt: now - 300_000, startedAt: now - 300_000, control: { holder: 'owner', since: now }, ...(failed() || stage() === 6 ? { error: 'The provider is overloaded' } : {}),
    })
    const data = () => ({ sessionId: 's1', title: 'Fix the greeting', repo: 'repo', branch: 'cc/fix-greeting', state: session().state, live: session().live, phase: session().phase, step: 'Working', files: [], filesCount: 1, costUsd: 0.42, turns: 1, startedAt: now - 300_000 })
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'pc-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data: data() } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(events().filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval' || p === '/api/claude-code/sessions/s1/question') return json(null)
      if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/x', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: true, ahead: 0, behind: 0, pushed: true, can: { commit: 'Nothing to commit.', push: 'Nothing to push.', pr: 'Nothing to open.' }, next: null })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
}
async function open(page: any, env: any) {
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session').getByTestId('ct-todos')
}
const stage = (page: any, n: number) => page.evaluate((n: number) => localStorage.setItem('__stage', String(n)), n)
const NOISE = { type: 'allow-console-error', description: 'status of 404' }

test('checklist: follows the task calls as they arrive, keeps its progress through a failed turn, a reopen and a retry, and starts again after a clear', async ({ page, env }, info) => {
  test.skip(!info.project.name.startsWith('large'), 'large only: at 900px the chat covers the New tab\'s Start coding button under a stubbed running session, so the helper cannot open the tab (as in sensible-defaults-terminal-allow-b3e4.spec.ts)')
  test.setTimeout(180_000); info.annotations.push(NOISE)
  await boot(page, env)
  await stage(page, 0)
  let todos = await open(page, env)
  await expect(todos).toContainText('0 of 3', { timeout: 15_000 })
  await expect(page.getByTestId('code-session')).not.toContainText('TaskCreate') // the list is the view of those calls, not tool rows

  // live: no reload between stages, the tab picks each update up by itself
  await stage(page, 1)
  await expect(todos).toContainText('Reading the code', { timeout: 20_000 })
  await expect(todos).toContainText('0 of 3')
  await stage(page, 2)
  await expect(todos).toContainText('1 of 3', { timeout: 20_000 }) // the first is done because the engine said so (the passing command alone did not move it)
  await expect(todos).toContainText('Writing the fix')
  await expect(todos).not.toContainText('Not finished')
  await page.screenshot({ path: info.outputPath('checklist-live.png') })

  // the turn fails; the tab is opened again: the same progress, the open item not finished, nothing done for it
  await stage(page, 3)
  todos = await open(page, env)
  await expect(todos).toContainText('1 of 3', { timeout: 15_000 })
  await expect(todos).toContainText('Not finished: Writing the fix')
  await expect(todos).toHaveAttribute('data-idle', '')
  await todos.getByRole('button').click()
  await expect(todos.locator('li')).toHaveCount(3)
  await expect(todos.locator('li.completed')).toHaveCount(1)
  await expect(todos.locator('li.in_progress')).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('checklist-failed-reopened.png') })

  // a retry carries the same list on
  await stage(page, 4)
  todos = await open(page, env)
  await expect(todos).toContainText('2 of 3', { timeout: 15_000 })
  await expect(todos).toContainText('Running the tests')
  await expect(todos).not.toContainText('Not finished')

  // the owner's own session stays live between turns: once the turn ends (no reload), and after one that failed, the open item is not being worked on
  const session = page.getByTestId('code-session')
  await expect(session).toHaveAttribute('data-status', 'running')
  await stage(page, 5)
  await expect(session).toHaveAttribute('data-status', 'idle', { timeout: 20_000 })
  await expect(session).toHaveAttribute('data-phase', 'running')
  await expect(todos).toContainText('Not finished: Running the tests')
  await expect(todos).toContainText('2 of 3')
  await page.screenshot({ path: info.outputPath('checklist-idle.png') })
  await stage(page, 6)
  await expect(session).toHaveAttribute('data-status', 'failed', { timeout: 20_000 })
  await expect(todos).toContainText('Not finished: Running the tests')

  // a cleared conversation numbers its tasks from 1 again: a new list, whole from its first task
  await stage(page, 7)
  await expect(todos).toContainText('0 of 2', { timeout: 20_000 })
  await expect(todos).toContainText('Reading the next issue')
  await expect(todos).not.toContainText('Not finished', { timeout: 20_000 })
})
