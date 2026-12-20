import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding tab smoothness (docs/research/coding-ui-teardown.md): a finished turn's Changes card, diff counts on groups, the fold's call count,
// the live row's clock, animated disclosures, and no rise-in for rows already there when the tab opens.
// Stubbed session, as feat-t3-style-transcript. SHOT_DIR, when set, receives screenshots named by the project.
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

test('settled turn: Changes card with counts, Open diff, per-file diff; the fold counts its calls; nothing rises on open', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...turn1] })
  const scroll = tab.locator('.ct-scroll')
  await expect(scroll.locator('.tl-fold')).toContainText('Worked for 22s', { timeout: 15_000 })
  await expect(scroll.locator('.tl-foldmeta')).toHaveText('\u00b7 7 tool calls') // read, grep, edit, bash, the subagent as one, 2 more bash; the thought is not a call
  await expect(scroll.locator('.tl-in')).toHaveCount(0) // everything was there when the tab opened: nothing rises
  const card = scroll.getByTestId('tl-changes')
  await expect(card).toBeVisible()
  await expect(card.locator('.tl-changes-head .tl-label')).toHaveText('1 file changed')
  await expect(card.locator('.tl-changes-head .tl-add')).toHaveText('+3')
  await expect(card.locator('.tl-changes-head .tl-del')).toHaveText('-3')
  await expect(card.getByTestId('tl-open-diff')).toBeVisible() // a git session has a Diff view
  // The card sits under the last words, above the turn end.
  expect(await scroll.evaluate((el) => { const t = [...el.querySelectorAll('.ct-text')].pop()!; const c = el.querySelector('[data-testid="tl-changes"]')!; return !!(t.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) })).toBe(true)
  await shot(page, 'smooth-settled', info)
  // Open: the file row, relative to the session folder, opens its diff. The disclosure is the shared animated Collapse.
  await card.locator('.tl-changes-head .tl-row').click()
  await expect(card.locator('.tl-changes-head .tl-row')).toHaveAttribute('aria-expanded', 'true')
  await expect(card.locator('.collapse.open .tl-entry .tl-target')).toHaveText('greeting.ts')
  await expect(card.locator('.collapse.open .tl-entry .tl-dir')).toHaveText(/^\s*src$/)
  await card.locator('.collapse.open .tl-entry .tl-row').click()
  await expect(card.locator('.tl-dl.add').first()).toBeVisible()
  await shot(page, 'smooth-changes-open', info)
  // The fold opens with the animated disclosure; the group that edited carries its +/-.
  await scroll.locator('.tl-foldbtn').click()
  const fold = scroll.locator('.tl-fold > .collapse')
  await expect(fold).toHaveClass(/\bopen\b/)
  const edited = scroll.locator('.tl-group', { has: page.locator('.tl-label', { hasText: 'Changed 1 file' }) }).first()
  await expect(edited.locator('.tl-add').first()).toHaveText('+3') // the folded group's own header (its rows mount on first open)
  // Closed again: the body stays mounted but inert and hidden (no Tab stops, no screen reader).
  await scroll.locator('.tl-foldbtn').click()
  await expect(fold).not.toHaveClass(/\bopen\b/)
  await expect(fold).toHaveAttribute('inert', '')
  await expect(scroll.locator('.tl-foldbody')).toBeHidden()
})

test('running turn: the live row carries a quiet clock from the message that started the turn; no Changes card while it runs', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [...turn1, ...running], state: 'running' })
  const scroll = tab.locator('.ct-scroll')
  const live = scroll.getByTestId('tl-live')
  await expect(live).toContainText('Running pnpm test:integration --runInBand', { timeout: 15_000 })
  const clock = live.getByTestId('tl-elapsed')
  await expect(clock).toHaveText(/^\d+s$|^\d+m \d{2}s$/)
  const first = await clock.textContent()
  await expect.poll(async () => clock.textContent(), { timeout: 5000 }).not.toBe(first) // it ticks
  await expect(scroll.getByTestId('tl-changes')).toHaveCount(1) // the first, finished turn's card; the running turn has none yet
  await live.getByRole('button').click()
  await expect(live.locator('.collapse.open .tl-list')).toContainText('Ran pnpm test')
  await shot(page, 'smooth-running', info)
})

test('reduced motion: disclosures still work and new rows do not move', async ({ page, env }) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const tab = await boot(page, env, { events: [...turn1] })
  const scroll = tab.locator('.ct-scroll')
  await expect(scroll.locator('.tl-fold')).toContainText('Worked for 22s', { timeout: 15_000 })
  await scroll.locator('.tl-foldbtn').click()
  await expect(scroll.locator('.tl-foldbody')).toBeVisible()
  const moving = await scroll.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => { const k = (a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []; return k.some((f) => f.transform || f.translate) }).length)
  expect(moving).toBe(0)
})
