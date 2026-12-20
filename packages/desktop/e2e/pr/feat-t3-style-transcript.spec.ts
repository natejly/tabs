import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding tab's transcript drawn T3-style: grouped work lines, the settled-turn fold, a live row, subagent cards with nested calls, thoughts, inline approval.
// Stubbed session (events as the server would log them). SHOT_DIR, when set, receives light/dark screenshots named by the project.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const EDIT = { file_path: 'src/greeting.ts', old_string: 'export function greet() {\n  return "hi"\n}', new_string: 'export function greet(who = name()) {\n  return `hello ${who}`.trim()\n}' }
const FAIL = '\u001b[31mExit code 1\u001b[0m\n FAIL  src/greeting.test.ts\n  Expected: "hello Ana"\n  Received: "hello  Ana"'
const turn1: Ev[] = [
  { kind: 'note', text: 'Owner: add a greeting helper and test it', from: 'owner', first: true },
  { kind: 'text', text: 'I will read the module, then change it and run the tests.' },
  { kind: 'thinking', text: 'The helper needs a default name. **Check** how `name()` is exported before touching the signature, then keep the change small.' },
  { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/repo/src/greeting.ts' } }, { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false },
  { kind: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'greet', path: '/repo/src' } }, { kind: 'tool_result', toolUseId: 'g1', tail: 'src/greeting.ts:1', isError: false },
  { kind: 'tool_use', id: 'e1', name: 'Edit', input: EDIT }, { kind: 'tool_result', toolUseId: 'e1', tail: '', isError: false },
  { kind: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm test --filter greeting' } }, { kind: 'tool_result', toolUseId: 'b1', tail: FAIL, isError: true },
  { kind: 'text', text: 'The test fails on a double space. I will ask a reviewer, then trim.' },
  { kind: 'tool_use', id: 'T1', name: 'Task', input: { subagent_type: 'reviewer', description: 'Review the greeting change', prompt: 'Look at the diff' } },
  { kind: 'tool_use', id: 'c1', name: 'Read', input: { file_path: '/repo/src/greeting.ts' }, agent: 'reviewer', parent: 'T1' }, { kind: 'tool_result', toolUseId: 'c1', tail: '', isError: false },
  { kind: 'thinking', text: 'Looks fine apart from the space.', agent: 'reviewer', parent: 'T1' },
  { kind: 'tool_use', id: 'c2', name: 'Grep', input: { pattern: 'trim' }, agent: 'reviewer', parent: 'T1' }, { kind: 'tool_result', toolUseId: 'c2', tail: '', isError: false },
  { kind: 'tool_result', toolUseId: 'T1', tail: 'Only the double space is wrong.', isError: false },
  { kind: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'pnpm test --filter greeting' } }, { kind: 'tool_result', toolUseId: 'b2', tail: ' PASS  src/greeting.test.ts\nTests: 1 passed, 1 total', isError: false },
  { kind: 'tool_use', id: 'b3', name: 'Bash', input: { command: 'git diff --stat' } }, { kind: 'tool_result', toolUseId: 'b3', tail: ' src/greeting.ts | 4 ++--', isError: false },
  { kind: 'text', text: 'Done: `greet` takes a default name and trims the result. Tests pass.' },
  { kind: 'result', costUsd: 0.42, turns: 1, durationMs: 22_000, subtype: 'success' },
]
const running: Ev[] = [
  { kind: 'note', text: 'Owner: now run the whole suite', from: 'owner' },
  { kind: 'text', text: 'Running the full suite.' },
  { kind: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'pnpm test' } }, { kind: 'tool_result', toolUseId: 'x1', tail: 'ok', isError: false },
  { kind: 'thinking', text: 'Waiting on the slow integration tests before I report back.' },
  { kind: 'tool_use', id: 'x2', name: 'Bash', input: { command: 'pnpm test:integration --runInBand' } },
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
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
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
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}
const shot = async (page: any, name: string, info: any) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }

test('settled turn: folded behind Worked for, then group, subagent card, thought and failure render', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...turn1] })
  const scroll = tab.locator('.ct-scroll')
  // Only the owner's message and the final text are out; the rest is behind one line.
  await expect(scroll.locator('.tl-fold')).toContainText('Worked for 22s', { timeout: 15_000 })
  await expect(scroll).toContainText('Done: greet takes a default name')
  await expect(scroll.locator('.tl-group, .tl-agent')).toHaveCount(0)
  await expect(scroll.locator('.spinner')).toHaveCount(0)
  await shot(page, 'settled-folded', info)
  await scroll.locator('.tl-foldbtn').click()
  await expect(scroll.locator('.tl-group > .tl-row .tl-label').first()).toHaveText('Changed 1 file and ran 1 command, performed 2 other actions') // thought + read + search + edit + command, at most two clauses
  await expect(scroll.locator('.tl-group > .tl-row .tl-label').nth(1)).toHaveText('Ran 2 commands') // the subagent card broke the run
  // A thought is one truncated line (markdown flattened), and the word Thought when open.
  await scroll.locator('.tl-group > .tl-row').first().click()
  await scroll.locator('.tl-group > .tl-row').nth(1).click()
  const t1 = scroll.locator('.tl-entry .tl-label', { hasText: 'The helper needs a default name' })
  await expect(t1).toBeVisible()
  await expect(t1).not.toContainText('**')
  await t1.click()
  await expect(scroll.locator('.tl-entry .tl-label', { hasText: /^Thought$/ })).toBeVisible()
  await expect(scroll.locator('.tl-md')).toContainText('Check')
  // The failed command shows a tinted icon and, opened, its exit code.
  await expect(scroll.locator('.tl-ico.bad').first()).toBeVisible()
  await scroll.locator('.tl-entry.error .tl-row').first().click()
  await expect(scroll.locator('.tl-exit')).toContainText('Exit code 1')
  await expect(scroll.locator('.tl-out')).not.toContainText('[31m')
  // The edit shows counts and an inline diff.
  await scroll.locator('.tl-entry', { hasText: 'Edited greeting.ts' }).locator('.tl-row').click()
  await expect(scroll.locator('.tl-dl.add').first()).toBeVisible()
  await expect(scroll.locator('.tl-dl.del').first()).toBeVisible()
  // The subagent is a card; its own calls nest under it, collapsed until opened.
  const card = scroll.getByTestId('tl-agent')
  await expect(card).toContainText('Review the greeting change')
  await expect(card).toContainText('3 steps')
  await expect(card.locator('.tl-agent-body')).toHaveCount(0)
  await card.locator('.tl-agent-head').click({ modifiers: ['ControlOrMeta'] })
  await expect(card.locator('.tl-agent-body')).toContainText('Read 1 file and searched code 1 time')
  await shot(page, 'settled-expanded', info)
})

test('running turn: one live row, only the shared text shimmer, no spinner on tools', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...turn1, ...running], state: 'running' })
  const scroll = tab.locator('.ct-scroll')
  const live = scroll.getByTestId('tl-live')
  await expect(live).toContainText('Running pnpm test:integration --runInBand', { timeout: 15_000 })
  await expect(live.getByRole('button')).toContainText('Running pnpm test:integration')
  expect(await live.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => (a as CSSAnimation).animationName !== 'shimmer-text').length)).toBe(0) // the running step may wear the shared text shimmer (feat-coding-live-shimmer); nothing else moves
  await expect(scroll.locator('.spinner')).toHaveCount(0)
  await expect(live).toContainText('Waiting on the slow integration tests') // the thought preview above the row
  await page.waitForTimeout(500)
  await shot(page, 'running', info)
  await live.getByRole('button').click() // the run so far opens under it
  await expect(live.locator('.tl-list')).toContainText('Ran pnpm test')
  await shot(page, 'running-open', info)
})

test('waiting for approval: the card carries the command; the inline row would only repeat it, so it is hidden', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...turn1.slice(0, 6), { kind: 'tool_use', id: 'z1', name: 'Bash', input: { command: 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build' } }], state: 'waiting' })
  await expect(tab.locator('.approval.pending')).toBeVisible({ timeout: 15_000 }) // the existing card keeps Approve and Deny
  await expect(tab.locator('.approval.pending')).toContainText('pnpm install --frozen-lockfile && pnpm build')
  await expect(tab.getByTestId('tl-approval')).toHaveCount(0)
  await page.waitForTimeout(500)
  await shot(page, 'approval', info)
})
