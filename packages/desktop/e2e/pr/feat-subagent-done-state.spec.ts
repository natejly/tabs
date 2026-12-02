import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A finished subagent reads as finished: green check avatar, "Done · steps · time", live group counts, and the running pill drops away.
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
    ;(window as any).__push = (e: any) => ev.push({ seq: ev.length + 1, at: Date.now(), ...e })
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

const task = (id: string, d: string): Ev => ({ kind: 'tool_use', id, name: 'Task', input: { subagent_type: 'worker', description: d, prompt: `Do: ${d}` } })
const kid = (id: string, parent: string): Ev[] => [{ kind: 'tool_use', id, name: 'Read', input: { file_path: `/repo/${id}.ts` }, agent: 'worker', parent }, { kind: 'tool_result', toolUseId: id, tail: '', isError: false }]
const push = (page: any, e: Ev) => page.evaluate((x: Ev) => (window as any).__push(x), e)
const base: Ev[] = [{ kind: 'note', text: 'go', from: 'owner', first: true }, task('A', 'First job'), task('B', 'Second job'), task('C', 'Third job'), ...kid('a1', 'A'), ...kid('a2', 'A'), ...kid('b1', 'B')]

test('finishing is visible live: check avatars, "Done" lines, header counts, and the pill counts only running agents', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: base, state: 'running' })
  const scroll = tab.locator('.ct-scroll')
  const group = scroll.getByTestId('tl-agentgroup')
  const pill = tab.getByTestId('ct-agents')
  await expect(group.getByTestId('tl-group-status')).toHaveText('3 working', { timeout: 15_000 })
  await expect(pill).toContainText('3 agents running')
  await group.locator('.tl-agent-head').click()
  const row = (t: string) => scroll.getByTestId('tl-agent').filter({ hasText: t })
  await push(page, { kind: 'tool_result', toolUseId: 'A', tail: 'ok', isError: false })
  await expect(group.getByTestId('tl-group-status')).toHaveText('1 done, 2 working', { timeout: 15_000 })
  await expect(row('First job').locator('.tl-avatar')).toHaveAttribute('data-state', 'ok')
  await expect(row('First job').locator('.tl-avatar.done .tl-icon, .tl-avatar.done svg')).toHaveCount(1)
  await expect(row('First job').locator('.tl-agent-sub')).toHaveText(/^Done · 2 steps · \d+s$/)
  await expect(row('Second job').locator('.tl-avatar')).toHaveAttribute('data-state', 'running')
  await expect(pill).toContainText('2 agents running')
  expect(await row('First job').locator('.tl-avatar').evaluate((el) => getComputedStyle(el).color)).not.toBe(await row('Second job').locator('.tl-avatar').evaluate((el) => getComputedStyle(el).color))
  await push(page, { kind: 'tool_result', toolUseId: 'B', tail: 'boom: the file is missing', isError: true })
  await expect(row('Second job').locator('.tl-agent-sub')).toHaveText('Failed: boom: the file is missing', { timeout: 15_000 })
  await expect(row('Second job').locator('.tl-avatar')).toHaveAttribute('data-state', 'error')
  await expect(pill).toContainText('1 agent running')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/done-mixed-${info.project.name}.png` })
  await push(page, { kind: 'tool_result', toolUseId: 'C', tail: 'ok', isError: false })
  await expect(group.getByTestId('tl-group-status')).toHaveText('2 done, 1 failed', { timeout: 15_000 })
  await expect(pill).toHaveCount(0)
})

test('all finished: the header says all done with a check, and every avatar is a check', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const events: Ev[] = [...base, { kind: 'tool_result', toolUseId: 'A', tail: 'ok', isError: false }, { kind: 'tool_result', toolUseId: 'B', tail: 'ok', isError: false }, { kind: 'tool_result', toolUseId: 'C', tail: 'ok', isError: false }, { kind: 'text', text: 'All three are back.' }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 40_000, subtype: 'success' }]
  const tab = await boot(page, env, { events, state: 'idle' })
  const scroll = tab.locator('.ct-scroll')
  await scroll.locator('.tl-foldbtn').click()
  const group = scroll.getByTestId('tl-agentgroup')
  await expect(group.getByTestId('tl-group-status')).toHaveText('all done', { timeout: 15_000 })
  await expect(group.getByTestId('tl-group-status').locator('svg')).toHaveCount(1)
  await expect(group.locator('.tl-avatars .tl-avatar.done')).toHaveCount(3)
  await expect(tab.getByTestId('ct-agents')).toHaveCount(0)
  expect(await group.locator('.tl-avatars .tl-avatar.pop').count()).toBe(0) // a settled transcript does not replay the pop
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/done-all-${info.project.name}.png` })
})
