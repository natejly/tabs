import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Subagent group card (T3's V2SubagentGroup) in the coding transcript, and the Claude Code approval card in chat showing what it will run.
// Stubbed session (events as the server would log them). SHOT_DIR, when set, receives light/dark screenshots named by the project.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const task = (id: string, sub: string, d: string): Ev => ({ kind: 'tool_use', id, name: 'Task', input: { subagent_type: sub, description: d, prompt: `Do: ${d}` } })
const kid = (id: string, parent: string, sub: string, name: string, input: Record<string, unknown>): Ev[] => [{ kind: 'tool_use', id, name, input, agent: sub, parent }, { kind: 'tool_result', toolUseId: id, tail: '', isError: false }]
const settled: Ev[] = [
  { kind: 'note', text: 'Owner: compare how T3 and Boathouse draw subagents', from: 'owner', first: true },
  { kind: 'text', text: 'I will send three researchers out in parallel.' },
  task('A', 'researcher', 'Research T3 transcript rows'), task('B', 'researcher', 'Research the approval card'), task('C', 'reviewer', 'Review the diff model'),
  ...kid('a1', 'A', 'researcher', 'Read', { file_path: '/repo/TimelineV2EventRow.tsx' }), ...kid('a2', 'A', 'researcher', 'Grep', { pattern: 'SubagentGroup' }),
  ...kid('b1', 'B', 'researcher', 'Read', { file_path: '/repo/prompts.ts' }),
  { kind: 'tool_result', toolUseId: 'A', tail: 'T3 stacks avatars and shows counts.', isError: false },
  { kind: 'tool_result', toolUseId: 'B', tail: 'The card has no preview for a command.', isError: false },
  { kind: 'tool_result', toolUseId: 'C', tail: 'Model looks right.', isError: false },
  { kind: 'text', text: 'All three are back: the group card is a small view-model change.' },
  { kind: 'result', costUsd: 0.4, turns: 1, durationMs: 83_000, subtype: 'success' },
]
const live: Ev[] = [
  { kind: 'note', text: 'Owner: research both in parallel', from: 'owner', first: true },
  { kind: 'text', text: 'REA confirms it is the same codebase. I will wait for the research reports.' },
  task('A', 'researcher', 'Research T3 transcript rows'), task('B', 'researcher', 'Research the approval card'),
  ...kid('a1', 'A', 'researcher', 'Read', { file_path: '/repo/TimelineV2EventRow.tsx' }),
]

async function boot(page: any, env: any, o: { events: Ev[]; state?: 'running' | 'waiting' | 'idle'; tasks?: Ev[] }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const state = o.state ?? 'idle'
    const ev = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = state === 'waiting' ? { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build', detail: 'In /repo\nrm -rf node_modules && pnpm install --frozen-lockfile && pnpm build' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state, live: state !== 'idle', step: state === 'running' ? 'Running tests' : undefined, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(o.tasks ? { tasks: o.tasks.map((t: any) => ({ at: now, ...t })) } : {}), ...(waiting ? { waiting } : {}) })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: state === 'waiting' ? 'waiting' : 'running', live: true, phase: state === 'waiting' ? 'needs_you' : 'running', // the chat card is the way in; the tab's own session record below carries the real state
     step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 60_000, ...(waiting ? { waiting } : {}) }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: o.chat ? [{ seq: 1, updatedSeq: 1, entryId: 'ap-1', agentId, sessionId, createdAt: now, body: o.chat }] : [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/control') { ((window as any).__ctl ??= []).push(String(init?.body)); return json({ applied: 'now' }) }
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

// fix/coding-tab-quieter: no green dot, no header "Running" badge, no raw engine system lines (Dev mode only).
const quiet: Ev[] = [
  { kind: 'note', text: 'Owner: research both in parallel', from: 'owner', first: true },
  { kind: 'note', text: 'Claude Code system/dev_intent: {"kind":"ios_app","trigger":"project_scan","written_at":"2026-11-30T10:00:00Z"}' },
  { kind: 'note', text: 'Conversation compacted (auto): 90000 → 12000 tokens' },
  { kind: 'text', text: 'REA confirms it is the same codebase. I will wait for the research reports.' },
  task('A', 'researcher', 'Research T3 transcript rows'), task('B', 'researcher', 'Research the approval card'),
  ...kid('a1', 'A', 'researcher', 'Read', { file_path: '/repo/TimelineV2EventRow.tsx' }),
]

test('running session with subagents: no green dot, no Running badge, no system/dev_intent line', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...quiet], state: 'running' })
  await expect(tab.getByTestId('tl-agentgroup')).toContainText('2 subagents', { timeout: 15_000 })
  await expect(tab.locator('.ct-head .cs-dot.running')).toHaveCount(1) // still in the DOM as a state class, but not drawn
  await expect(tab.locator('.ct-head .cs-dot')).toBeHidden()
  await expect(tab.locator('.ct-head').getByText('Running', { exact: true })).toHaveCount(0)
  await expect(tab.locator('.tl-dot')).toHaveCount(0) // subagent avatars carry no status dot unless one failed
  await expect(tab).toContainText('Conversation compacted') // a real notice stays
  await expect(tab).not.toContainText('system/dev_intent')
  await expect(tab).not.toContainText('ios_app')
  await shot(page, 'quiet-running', info)
})

test('background tasks: no line under the transcript, listed in Details with Stop', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tasks = [{ id: 't1', description: 'npm run dev', status: 'running', kind: 'local_bash' }, { id: 't2', description: 'Research T3 transcript rows', status: 'running', kind: 'local_agent' }, { id: 't3', description: 'Review the diff model', status: 'running', kind: 'local_agent' }]
  const tab = await boot(page, env, { events: [...quiet], state: 'running', tasks })
  await expect(tab.getByTestId('tl-agentgroup')).toContainText('2 subagents', { timeout: 15_000 })
  await expect(tab.getByTestId('ct-tasks')).toHaveCount(0) // the line under the transcript is gone
  await expect(tab).not.toContainText('agents, 1 shell running')
  const dt = page.getByTestId('ct-details-toggle')
  if ((await dt.getAttribute('aria-pressed')) !== 'true') await dt.click()
  const sec = page.getByRole('region', { name: 'Background tasks' })
  await expect(sec).toContainText('2 agents, 1 shell running')
  await expect(sec.getByTestId('ct-task')).toHaveCount(3)
  await shot(page, 'quiet-tasks', info)
  await sec.getByTestId('ct-task-stop').first().click()
  await expect.poll(() => page.evaluate(() => (window as any).__ctl)).toContain('{"op":"stopTask","value":"t1"}')
})

test('Sessions list rows have no running dot', async ({ page, env }) => {
  test.setTimeout(90_000)
  await boot(page, env, { events: [...quiet], state: 'running' })
  await openSessions(page)
  const row = page.getByTestId('sessions-panel').locator('[data-session="s1"]')
  await expect(row.locator('.cs-dot')).toBeHidden()
  await expect(row).toContainText('Running') // the word stays: only the green dot is gone
})
