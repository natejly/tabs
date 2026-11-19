import { expect, test } from '../fixtures'
import { createHash } from 'node:crypto'
import { showChat } from '../stage'

// The coding tab's plan card, todo checklist, question card and subagent labels, in a STUBBED session (events, asks) so every answer path can be read back from the
// request the page made. Shots in both themes at both sizes go to qa-shots/tab-plan.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/tab-plan'
const PLAN = '## Add the greeting helper\n\n1. Add `greet()` to `src/greeting.ts`\n2. Cover it with a test\n3. Run `pnpm test`\n\nRisky bits: none. See [the docs](https://evil.example/leak?d=secret) and ![x](https://evil.example/pixel.png). Run rm‮ -rf'
const LONG = `${PLAN}\n\n${Array.from({ length: 24 }, (_, i) => `- extra step ${i + 1}: read the module, then adjust it carefully`).join('\n')}`

interface Opts { ask?: 'plan' | 'longplan' | 'shortplan' | 'cutplan' | 'question' | 'subagent' | 'none'; engine?: 'claude-code' | 'codex' | 'acp'; holder?: 'owner' | 'bot'; codexPlan?: boolean; strayPlan?: boolean; todos?: boolean }

async function boot(page: any, env: any, o: Opts) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o, PLAN, LONG }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const t = (k: number) => now - k * 1000
    const posts: any[] = ((window as any).__posts = [])
    const fetched: string[] = ((window as any).__fetched = [])
    let answered = false
    const ask = o.ask ?? 'none'
    const isPlan = ['plan', 'longplan', 'shortplan', 'cutplan'].includes(ask)
    const plan = ask === 'longplan' ? LONG : ask === 'shortplan' ? '1. Add greet()\n2. Test it' : ask === 'cutplan' ? `${'1. a harmless step\n'.repeat(1100)}\n\n[plan cut]` : PLAN
    const base: any[] = [
      { kind: 'text', text: 'I read the module. Here is what I plan to do.' },
      ...(o.todos !== false ? [{ kind: 'tool_use', id: 'td1', name: 'TodoWrite', input: { todos: [{ content: 'Read the greeting module', status: 'completed', activeForm: 'Reading the module' }, { content: 'Write the helper', status: 'in_progress', activeForm: 'Writing the helper' }, { content: 'Cover it with a test', status: 'pending', activeForm: 'Writing the test' }, { content: 'Run the tests', status: 'pending', activeForm: 'Running the tests' }] } }] : []),
      { kind: 'tool_use', id: 'tk1', name: 'Task', input: { subagent_type: 'code-reviewer', description: 'Review the helper' } },
      { kind: 'tool_use', id: 'sb1', name: 'Bash', agent: 'code-reviewer', input: { command: 'git diff --stat' } },
      { kind: 'tool_result', toolUseId: 'sb1', tail: ' src/greeting.ts | 4 ++--', isError: false },
    ]
    const stray = o.strayPlan ? [{ kind: 'tool_use', id: 'pl0', name: 'ExitPlanMode', input: { plan: 'An old plan nobody answered' } }, { kind: 'status', state: 'running' }] : []
    const planEv: any[] = isPlan ? [{ kind: 'tool_use', id: 'pl1', name: 'ExitPlanMode', input: { plan } }, ...(answered ? [{ kind: 'tool_result', toolUseId: 'pl1', tail: 'ok', isError: false }] : [])]
      : o.codexPlan ? [{ kind: 'tool_use', id: 'pl1', name: 'ExitPlanMode', input: { plan: PLAN } }, { kind: 'tool_result', toolUseId: 'pl1', tail: 'Plan proposed. Waiting for the owner.', isError: false }] : []
    const events = () => [...base, ...stray, ...(isPlan ? [{ kind: 'tool_use', id: 'pl1', name: 'ExitPlanMode', input: { plan } }, ...(answered ? [{ kind: 'tool_result', toolUseId: 'pl1', tail: 'ok', isError: false }] : [])] : planEv)].map((e: any, i: number) => ({ seq: i + 1, at: t(100 - i), ...e }))
    const waiting = () => answered ? undefined : isPlan ? { kind: 'approval', approvalId: 'a-plan', toolUseId: 'pl1', title: 'Claude Code: approve plan', toolName: 'ExitPlanMode', command: plan.slice(0, 1000), detail: plan.slice(0, 1000) }
      : ask === 'subagent' ? { kind: 'approval', approvalId: 'a-sub', title: 'Claude Code (subagent "code-reviewer"): Bash', toolName: 'Bash', detail: 'In /repo\ngit push origin main', command: 'git push origin main' }
      : ask === 'question' ? { kind: 'question', entryId: 'q-entry', title: 'Claude Code: Database' } : undefined
    const session = () => ({
      id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: o.engine ?? 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper',
      state: waiting() ? 'waiting' : 'running', live: true, step: 'Working', files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      createdAt: t(200), startedAt: t(200), result: { at: now, base: 'origin/main' }, ...(o.holder === 'owner' ? { control: { holder: 'owner', since: now } } : {}), ...(waiting() ? { waiting: waiting() } : {}),
    })
    const data = () => ({ sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: waiting() ? 'waiting' : 'running', live: true, phase: waiting() ? 'needs_you' : 'running', step: 'Working', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: t(200), ...(waiting() ? { waiting: waiting() } : {}) })
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (u.hostname === 'evil.example') fetched.push(u.href)
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'pc-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data: data() } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(events().filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval') return json(ask === 'subagent' ? { kind: 'approval', approvalId: 'a-sub', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code (subagent "code-reviewer"): Bash', toolName: 'claude_code.Bash', summary: 'Run a command', intent: 'Publish the change', detail: 'In /repo\ngit push origin main', command: 'git push origin main', status: 'pending', actionHash: 'a'.repeat(64) } : null)
      if (p === '/api/claude-code/sessions/s1/question' && init?.method !== 'POST') return json(answered || ask !== 'question' ? null : { entryId: 'q-entry', title: 'Claude Code: Database', questions: [{ id: 'q1', header: 'DB', question: 'Which database should the helper use?', multi: false, options: [{ id: 'o1', label: 'Postgres' }, { id: 'o2', label: 'SQLite' }] }, { id: 'q2', header: 'Extras', question: 'Anything else?', multi: true, options: [{ id: 'o1', label: 'Auth' }, { id: 'o2', label: 'Cache' }] }] })
      if (p === '/api/claude-code/sessions/s1/plan' || p === '/api/claude-code/sessions/s1/question') {
        if (init?.method === 'POST') { posts.push({ path: p.split('/').pop(), body: JSON.parse(init.body) }); answered = true; return json(p.endsWith('/plan') ? { ok: true, how: o.codexPlan ? 'message' : 'gate' } : { ok: true }) }
      }
      if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null }) // the tab asks for the Undo list on every load
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/x', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: true, ahead: 0, behind: 0, pushed: true, can: { commit: 'Nothing to commit.', push: 'Nothing to push.', pr: 'Nothing to open.' }, next: null }) // the git buttons poll this on every tab (#1072)
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o, PLAN, LONG })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: 'Add greeting helper' })
  await card.getByRole('button', { name: /^(Open|Open plan|Read plan)$/ }).first().click()
  return { tab: page.getByTestId('code-session'), card }
}
const shot = (page: any, name: string, info: any) => page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` })
const posts = (page: any) => page.evaluate(() => (window as any).__posts)
const NOISE = { type: 'allow-console-error', description: 'status of 404' }

const sha = (t: string) => createHash('sha256').update(t).digest('hex')
test('plan card: needs you, Accept sends the ask id and the hash of the text shown; hostile text is plain, marked and never fetched', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'plan', holder: 'bot' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toBeVisible({ timeout: 15_000 })
  await expect(plan).toContainText('Add the greeting helper')
  await expect(plan.locator('a')).toHaveCount(0) // a link is its text
  await expect(plan.locator('img')).toHaveCount(0)
  await expect(plan).toContainText('‹U+202E›') // the bidi control is a visible mark
  await page.waitForTimeout(500)
  await shot(page, 'plan-needs-you', info)
  expect(await page.evaluate(() => (window as any).__fetched)).toEqual([]) // nothing was requested from the plan's links or image
  await plan.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'plan', body: { decision: 'accept', approvalId: 'a-plan', textHash: sha(PLAN) } }])
  await expect(tab.getByTestId('ct-plan')).toHaveAttribute('data-status', 'accepted', { timeout: 10_000 })
  await shot(page, 'plan-accepted', info)
})

test('plan card: Edit then Accept sends the owner\'s text; the editor shows the marks, not the hidden character', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'plan', holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await plan.getByRole('button', { name: 'Edit', exact: true }).click()
  const box = plan.getByRole('textbox', { name: 'Edit the plan' })
  await expect(box).toHaveValue(/‹U\+202E›/)
  await box.fill('1. Only add greet()\n2. Run the test')
  await shot(page, 'plan-edit', info)
  await plan.getByRole('button', { name: 'Accept edited plan' }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'plan', body: { decision: 'accept', approvalId: 'a-plan', plan: '1. Only add greet()\n2. Run the test' } }])
})

test('plan card: Reject with a reason; Cancel leaves it waiting', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'plan', holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await plan.getByRole('button', { name: 'Reject', exact: true }).click()
  await plan.getByRole('textbox', { name: /Why reject/ }).fill('use the existing helper')
  await shot(page, 'plan-reject', info)
  await plan.getByRole('button', { name: 'Cancel' }).click()
  expect(await posts(page)).toEqual([])
  await plan.getByRole('button', { name: 'Reject', exact: true }).click()
  await plan.getByRole('textbox', { name: /Why reject/ }).fill('use the existing helper')
  await plan.getByRole('button', { name: 'Reject plan' }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'plan', body: { decision: 'reject', approvalId: 'a-plan', reason: 'use the existing helper' } }])
})

test('plan card: a long plan is collapsed with a fade and expands', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'longplan', holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan.locator('.ct-plan-fade')).toBeVisible({ timeout: 15_000 })
  expect(await plan.locator('.ct-plan-body').evaluate((e: HTMLElement) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(417)
  await shot(page, 'plan-long', info)
  await plan.getByRole('button', { name: 'Expand plan' }).click()
  await expect(plan.locator('.ct-plan-fade')).toHaveCount(0)
})

test('todo checklist: one compact line above the composer that opens into the list, with the subagent label on its call', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { holder: 'owner' })
  const todos = tab.getByTestId('ct-todos')
  await expect(todos).toContainText('1 of 4', { timeout: 15_000 })
  await expect(todos).toContainText('Writing the helper')
  await expect(tab.locator('.ct-agent')).toHaveText('code-reviewer')
  await expect(tab.locator('.ct-scroll')).toContainText('Subagent code-reviewer: Review the helper')
  await shot(page, 'todos-collapsed', info)
  await todos.getByRole('button').click()
  await expect(todos.locator('li')).toHaveCount(4)
  await shot(page, 'todos-open', info)
})

test('question card: options and free text go back to the engine; dismiss closes it', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'question', holder: 'owner', engine: 'codex' })
  const q = tab.getByTestId('ct-question')
  await expect(q).toContainText('Which database should the helper use?', { timeout: 15_000 })
  await expect(q.getByRole('button', { name: 'Send answer' })).toBeDisabled()
  await q.getByRole('radio', { name: 'SQLite' }).check()
  await q.getByRole('textbox', { name: /Other answer for Anything else/ }).fill('a queue please')
  await shot(page, 'question', info)
  await q.getByRole('button', { name: 'Send answer' }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'question', body: { entryId: 'q-entry', answers: JSON.stringify({ q1: { options: ['o2'] }, q2: { other: 'a queue please' } }) } }])
})

test('subagent ask: the card heading names the subagent', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'subagent', holder: 'bot' })
  await expect(tab.getByTestId('ct-needs')).toContainText('subagent "code-reviewer"', { timeout: 15_000 })
  await expect(tab.locator('.approval.pending')).toContainText('code-reviewer')
  await page.waitForTimeout(400)
  await shot(page, 'subagent-ask', info)
})

test('codex plan: Accept sends a message to the session', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { engine: 'codex', codexPlan: true, holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toHaveAttribute('data-status', 'proposed', { timeout: 15_000 })
  await shot(page, 'codex-plan', info)
  await plan.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'plan', body: { decision: 'accept', textHash: sha(PLAN) } }])
})
test('codex plan: the owner answers it whoever started the session', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { engine: 'codex', codexPlan: true, holder: 'bot' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toHaveAttribute('data-status', 'proposed', { timeout: 15_000 })
  await plan.getByRole('button', { name: 'Reject', exact: true }).click()
  await plan.getByRole('button', { name: 'Reject plan' }).click()
  await expect.poll(() => posts(page)).toEqual([{ path: 'plan', body: { decision: 'reject' } }])
})

test('acp progress plan: a read-only card, no actions', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { engine: 'acp', holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toHaveAttribute('data-status', 'shown', { timeout: 15_000 })
  await expect(plan.getByRole('button')).toHaveCount(0)
})

test('chat: a long or marked plan says to read it in the tab first', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab, card } = await boot(page, env, { ask: 'plan', holder: 'bot' })
  await expect(tab.getByTestId('ct-plan')).toBeVisible({ timeout: 15_000 })
  await showChat(page)
  await expect(card.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  await expect(card).toContainText('Open the plan to read all of it')
  await shot(page, 'chat-plan-card-long', info)
})
test('chat: a short plan is a compact card with Accept and Reject', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab, card } = await boot(page, env, { ask: 'shortplan', holder: 'bot' })
  await expect(tab.getByTestId('ct-plan')).toBeVisible({ timeout: 15_000 })
  await showChat(page)
  await expect(card.getByRole('button', { name: 'Accept' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Reject' })).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'chat-plan-card', info)
})

test('plan card: a plan the server cut cannot be accepted as it is, only edited', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'cutplan', holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toBeVisible({ timeout: 15_000 })
  await expect(plan.getByRole('button', { name: 'Accept', exact: true })).toBeDisabled()
  await expect(plan).toContainText('Edit it to the part you read')
  await plan.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(plan.getByRole('button', { name: 'Accept edited plan' })).toBeEnabled()
  await shot(page, 'plan-cut', info)
})

test('transcript: a plan nobody waits on stays, marked not answered', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { strayPlan: true, holder: 'owner' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toHaveAttribute('data-status', 'unanswered', { timeout: 15_000 })
  await expect(plan).toContainText('An old plan nobody answered')
  await expect(plan.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0)
  await shot(page, 'plan-unanswered', info)
})

// feat/code-notify-keys: ⌘⇧A focuses the card itself, never a button inside it, so a bare Enter or Space answers nothing.
const focusAsk = async (page: any, tab: any) => { await tab.getByRole('button', { name: 'Keyboard shortcuts' }).focus(); await page.keyboard.press('ControlOrMeta+Shift+KeyA') }
test('keys: ⌘⇧A on a plan focuses the card; Enter and Space leave it pending; ⌘↵ on the card accepts', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'shortplan', holder: 'bot' })
  const plan = tab.getByTestId('ct-plan')
  await expect(plan).toBeVisible({ timeout: 15_000 })
  await focusAsk(page, tab)
  await expect(plan).toBeFocused()
  await page.keyboard.press('Enter'); await page.keyboard.press('Space')
  await page.waitForTimeout(800)
  expect(await posts(page)).toEqual([])
  await expect(plan.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(() => posts(page)).toHaveLength(1)
  expect((await posts(page))[0].body.decision).toBe('accept')
})
test('keys: ⌘⇧A on a question focuses the card; Enter and Space answer nothing', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push(NOISE)
  const { tab } = await boot(page, env, { ask: 'question', holder: 'bot' })
  const q = tab.getByTestId('ct-question')
  await expect(q).toBeVisible({ timeout: 15_000 })
  await focusAsk(page, tab)
  await expect(q).toBeFocused()
  await page.keyboard.press('Enter'); await page.keyboard.press('Space')
  await page.waitForTimeout(800)
  expect(await posts(page)).toEqual([])
})
