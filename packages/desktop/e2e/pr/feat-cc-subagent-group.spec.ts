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
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state, live: state !== 'idle', step: state === 'running' ? 'Running tests' : undefined, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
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

test('settled: three parallel subagents are one collapsed card, then a row each, then a row\'s own steps', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...settled] })
  const scroll = tab.locator('.ct-scroll')
  await scroll.locator('.tl-foldbtn').click()
  const group = scroll.getByTestId('tl-agentgroup')
  await expect(group).toContainText('3 subagents', { timeout: 15_000 })
  await expect(group).toContainText('all done')
  await expect(group.locator('.tl-avatars .tl-avatar')).toHaveCount(3)
  await expect(group.locator('.tl-agent-time')).toHaveText(/^\d+s$/) // events are stubbed 2s apart: only the shape matters
  await expect(group.locator('.tl-agent-list')).toHaveCount(0) // collapsed
  await expect(scroll.getByTestId('tl-agent')).toHaveCount(0)
  await shot(page, 'group-collapsed', info)
  await group.locator('.tl-agent-head').first().click()
  await expect(group.getByTestId('tl-agent')).toHaveCount(3)
  await expect(group.getByTestId('tl-agent').first()).toContainText('Research T3 transcript rows')
  await expect(group.getByTestId('tl-agent').first()).toContainText('T3 stacks avatars') // the result line
  await group.getByTestId('tl-agent').first().locator('.tl-agent-head').click({ modifiers: ['ControlOrMeta'] }) // a child opens its own steps
  await expect(group.locator('.tl-agent-body').first()).toContainText('Read 1 file and searched code 1 time')
  await shot(page, 'group-expanded', info)
})

test('live: working count in blue, a ticking clock, rows show what each is doing', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...live], state: 'running' })
  const scroll = tab.locator('.ct-scroll')
  const group = scroll.getByTestId('tl-agentgroup')
  await expect(group).toContainText('2 subagents', { timeout: 15_000 })
  await expect(group.locator('.tl-agent-sub')).toHaveText('2 working')
  await expect(group.locator('.tl-agent-sub')).toHaveClass(/info/)
  await expect(group).not.toHaveClass(/calm/) // active: full strength
  const t0 = await group.locator('.tl-agent-time').innerText()
  await expect(group.locator('.tl-agent-time')).not.toHaveText(t0, { timeout: 5_000 }) // ticks
  await group.locator('.tl-agent-head').first().click()
  await expect(group.getByTestId('tl-agent').first()).toContainText('Read TimelineV2EventRow.tsx') // its latest step
  await expect(group.getByTestId('tl-agent').first().locator('.tl-agent-status')).toHaveCount(0) // a running row says what it does, not a "Running" word
  await shot(page, 'group-live', info)
})

test('chat approval card shows the command, the session title and an Open session link', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const command = 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build'
  const chat = { kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Bash', intent: 'Run a complex command', detail: `In /repo\n${command}`, command, folded: true, context: 'Add greeting helper', open: { label: 'Open session', kind: 'code', ref: 's1', title: 'Add greeting helper' }, status: 'pending', actionHash: 'h', grant: true }
  const stage = await boot(page, env, { events: [...settled.slice(0, 2)], state: 'waiting', chat })
  const show = page.getByTestId('chat-identity') // a narrow window starts with the chat folded away
  if (await show.count()) await show.click()
  const card = stage.locator('.approval.pending')
  await expect(card).toContainText('Run a complex command', { timeout: 15_000 }) // the act is the title, the engine the context line (#1181)
  await expect(card.locator('.approval-preview')).toContainText(command) // not an empty Details
  await expect(card.locator('.approval-context')).toContainText('Add greeting helper')
  await expect(card.getByRole('button', { name: 'Open session' })).toBeVisible()
  await expect(card.locator('.approval-more')).toContainText('More') // the menu is named, not a bare ellipsis
  await shot(page, 'approval-card', info)
  await card.getByRole('button', { name: 'Open session' }).click()
  await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 15_000 })
})
