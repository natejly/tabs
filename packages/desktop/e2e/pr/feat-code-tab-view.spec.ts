import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// The tab's git header (#1072) asks for /git, which these stubbed sessions do not serve: that 404 is expected, whenever it lands.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

// Panels of the coding tab in a rich, STUBBED session (events, approval entry, diff, terminal), shot in both themes: PHASE=before|after names the files.
const PHASE = process.env.SHOT_PHASE ?? 'after'
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-tab/view'
const DIFF = [
  { path: 'src/greeting.ts', status: 'M', patch: '@@ -1,6 +1,9 @@\n import { name } from "./name"\n \n-export function greet() {\n-  return "hi"\n+export function greet(who = name()) {\n+  const hello = `hello ${who}`\n+  return hello.trim()\n }\n+\n+export const farewell = (who: string) => `bye ${who}`\n' },
  { path: 'src/greeting.test.ts', status: 'A', patch: '@@ -0,0 +1,5 @@\n+import { greet } from "./greeting"\n+test("greets", () => {\n+  expect(greet("Ana")).toBe("hello Ana")\n+})\n' },
  { path: 'README.md', status: 'D', patch: '@@ -1,3 +0,0 @@\n-# old\n-\n-notes\n' },
]

async function boot(page: any, env: any, o: { dev?: boolean; empty?: boolean; waiting?: boolean; holder?: 'owner' | 'bot'; live?: boolean }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o, DIFF }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const t = (k: number) => now - k * 1000
    const ev: any[] = o.empty ? [] : [
      { kind: 'text', text: 'I will add a greeting helper with a default name, then cover it with a test.' },
      { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/greeting.ts' } },
      { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false },
      { kind: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/greeting.ts' } },
      { kind: 'tool_result', toolUseId: 'e1', tail: '', isError: false },
      { kind: 'tool_use', id: 'e2', name: 'Write', input: { file_path: 'src/greeting.test.ts', content: 'x' } },
      { kind: 'tool_result', toolUseId: 'e2', tail: '', isError: false },
      { kind: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm test --filter greeting' } },
      { kind: 'tool_result', toolUseId: 'b1', tail: ' FAIL  src/greeting.test.ts\n  greets\n    Expected: "hello Ana"\n    Received: "hello  Ana"\n\nTests: 1 failed, 1 total', isError: true },
      { kind: 'text', text: 'The test failed on a double space. I will **trim** the result:\n\n```ts\nreturn hello.trim()\n```\n\nand run it again.' },
      { kind: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'pnpm test --filter greeting' } },
      { kind: 'tool_result', toolUseId: 'b2', tail: ' PASS  src/greeting.test.ts\nTests: 1 passed, 1 total', isError: false },
      { kind: 'result', costUsd: 0.42, turns: 1, durationMs: 90000, subtype: 'success' },
      { kind: 'note', text: o.holder === 'owner' ? 'Owner: also export a farewell helper' : 'Ships as a branch only (nothing is pushed)', ...(o.holder === 'owner' ? { from: 'owner' } : {}) },
      ...(o.holder === 'owner' ? [{ kind: 'note', text: 'Bot: remember to run the linter', from: 'bot', botId: agentId }] : []),
      ...(o.holder === 'owner' ? [{ kind: 'text', text: 'Added `farewell` next to `greet`.' }, { kind: 'note', text: 'Owner (queued): and mention it in the README', from: 'owner' }] : []),
    ].map((e: any, i: number) => ({ seq: i + 1, at: t(200 - i), ...e }))
    const session = () => ({
      id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper',
      state: o.waiting ? 'waiting' : 'running', live: o.live !== false, step: o.waiting ? undefined : 'Running tests', files: ['src/greeting.ts', 'src/greeting.test.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      createdAt: t(200), startedAt: t(200), result: { at: now, base: 'origin/main' }, ...(o.holder === 'owner' ? { control: { holder: 'owner', since: now } } : {}),
      ...(o.waiting ? { waiting: { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', detail: 'In /repo\npnpm install && pnpm build' } } : {}),
    })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: o.waiting ? 'waiting' : 'running', live: true, phase: o.waiting ? 'needs_you' : 'running', step: 'Running tests', files: [], filesCount: 2, costUsd: 0.42, turns: 2, startedAt: t(200), ...(o.waiting ? { waiting: session().waiting } : {}) }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval') return json({ kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Run a command', intent: 'Install dependencies and build the project', detail: 'In /repo\npnpm install && pnpm build', status: 'pending', actionHash: 'a'.repeat(64), remember: 'Always allow for this session' })
      // the header's git toolbar polls this; a 404 here logged a console error that raced the tests' own 404 allowance
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: DIFF })
      if (p === '/api/claude-code/sessions/s1/term') return json({ text: '$ pnpm test --filter greeting\r\n\x1b[32m PASS \x1b[0m src/greeting.test.ts\r\nTests: 1 passed, 1 total\r\n', next: 99, reset: false, source: 'log' })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o, DIFF })
  if (o.dev) await page.evaluate(() => (window as any).desktop.setDevMode(true)) // the Terminal view is Dev mode only
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: 'Add greeting helper' })
  await card.getByRole('button', { name: 'Open', exact: true }).click()
  return { tab: page.getByTestId('code-session'), card }
}
const shot = (page: any, name: string, info: any) => page.screenshot({ path: `${SHOTS}/${PHASE}-${name}-${info.project.name}.png` })

test('panels: transcript with tool rows, owner messages', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const { tab } = await boot(page, env, { holder: 'owner' })
  await expect(tab.locator('.ct-scroll')).toContainText('Added', { timeout: 15_000 })
  await expect(tab.locator('.ct-bubble')).toHaveCount(2) // the owner's two sends
  await expect(tab.locator('.ct-botsent')).toContainText('Throwaway sent') // a Bot's send is its own row, not a bubble
  await page.waitForTimeout(600)
  await shot(page, 'tab-driving', info)
})
test('panels: bot driving, running', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const { tab } = await boot(page, env, {})
  await expect(tab.locator('.ct-scroll')).toContainText('double space', { timeout: 15_000 })
  await page.waitForTimeout(600)
  await shot(page, 'tab-running', info)
  await tab.getByRole('button', { name: 'Hide tool calls' }).click()
  await shot(page, 'tab-tools-hidden', info)
})
test('panels: needs you', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const { tab } = await boot(page, env, { waiting: true })
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 15_000 })
  await ask.evaluate((el: HTMLElement) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await shot(page, 'tab-needs-you', info)
})
test('panels: empty', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const { tab } = await boot(page, env, { empty: true })
  await expect(tab.locator('.ct-title')).toBeVisible()
  await shot(page, 'tab-empty', info)
})
test('panels: diff and terminal beside the tab, chat card', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const { tab } = await boot(page, env, { holder: 'owner', dev: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Added', { timeout: 15_000 })
  await tab.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(page.getByTestId('code-view-diff')).toContainText('src/greeting.ts', { timeout: 10_000 })
  await page.waitForTimeout(400)
  await shot(page, 'diff', info)
  // With the diff beside it the tab is narrow: its views fold into "More actions".
  const term = tab.getByRole('button', { name: 'Terminal', exact: true })
  if (await term.count()) await term.click()
  else { await tab.getByRole('button', { name: 'More actions' }).click(); await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click() }
  await expect(page.getByTestId('code-term-view')).toBeVisible()
  await page.waitForTimeout(900)
  await shot(page, 'terminal', info)
  await showChat(page)
  await page.waitForTimeout(300)
  await shot(page, 'chat-card', info)
})
