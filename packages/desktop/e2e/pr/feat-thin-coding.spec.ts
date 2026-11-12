import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { shotPath } from '../shot'
import { openSettingsPage } from '../settingsNav'

// Sessions, the transcript, the widget action route, diff, terminal and Inbox are STUBBED at fetch (no real claude, no PTY, no git, no gh).
// Electron file:// fetches are not seen by page.route, so the stub is an init script driven by localStorage (inert unless a test sets it).
const NOW = () => Date.now()
const PR = { url: 'https://github.com/o/r/pull/7', number: 7, state: 'open', draft: false, checks: 'passed', verifiedAt: 1 }
const WAIT_CMD = 'npm test -- --run\nthen cat results.json\nand a third line that must not show'
const SUMMARY = 'Added a /hello route and a test for it. Verified: pnpm typecheck passes. Not verified: the dev server was not started. '.repeat(6) + '\n\n```ts\nexport const hello = () => "hi"\n```\n\n<script>window.__pwned = 1</script>'

const card = (key: string, title: string, over: Record<string, unknown>) => ({
  key, title, data: { sessionId: `s-${key}`, title, repo: 'api', branch: `cc/${key}`, state: 'idle', live: false, files: [], filesCount: 0, costUsd: 0.42, turns: 7, startedAt: NOW() - 95_000, ...over },
  state: over.state === 'failed' ? 'failed' : over.live ? 'active' : 'done',
})
const CARDS = [
  card('running', 'Add hello route', { phase: 'running', state: 'running', live: true, step: 'Editing src/hello.ts' }),
  card('approve', 'Fix flaky test', { phase: 'needs_you', state: 'waiting', live: true, waiting: { kind: 'approval', approvalId: 'ap1', title: 'Run npm test?', detail: WAIT_CMD, canAlways: true } }),
  card('question', 'Pick a base branch', { phase: 'needs_you', state: 'waiting', live: true, waiting: { kind: 'question', entryId: 'q1', title: 'Which branch should I base this on?' } }),
  card('terminal', 'Trust the folder', { phase: 'needs_you', state: 'waiting', live: true, waiting: { title: 'Claude Code is asking whether to trust this folder' } }),
  card('pr', 'Ship the theme tokens', { phase: 'ready', commitsAhead: 3, filesChanged: 5, insertions: 120, deletions: 14, pushed: true, dirty: false, reviewOn: 'pr', pr: PR, message: SUMMARY, base: 'origin/main' }),
  card('branch', 'Refactor the paging code', { phase: 'ready', commitsAhead: 2, filesChanged: 3, insertions: 40, deletions: 9, pushed: false, dirty: true, reviewOn: 'local', prNote: 'No remote: work is on branch cc/branch only.', message: 'Split the paging helper in two.', base: 'main' }),
  card('nochange', 'Look into the slow test', { phase: 'no_changes', commitsAhead: 0, filesChanged: 0, dirty: false, message: 'The test is slow because of the fixture. Nothing needed changing, so I made no commit.' }),
  card('failed', 'Migrate the config file', { phase: 'failed', state: 'failed', error: 'Claude Code exited with code 1 while reading the config.' }),
  card('stopped', 'Try the experimental flag', { phase: 'stopped', state: 'stopped' }),
  card('done', 'Bump the SDK', { phase: 'done', commitsAhead: 1, filesChanged: 2, pr: { ...PR, state: 'merged' }, message: 'should not show once done' }),
]
const session = (agentId: string, key: string, title: string, over: Record<string, unknown> = {}) => ({
  id: `s-${key}`, agentId, repoId: 'r1', cwd: '/repo', title, prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'idle', live: false, files: [], costUsd: 0.4, turns: 3,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: NOW() - 600_000, ...over,
})
const DIFF = {
  base: 'origin/main',
  files: [
    { path: 'src/hello.ts', status: 'A', patch: 'diff --git a/src/hello.ts b/src/hello.ts\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/src/hello.ts\n@@ -0,0 +1,3 @@\n+export const hello = () => "hi"\n+\n+export default hello\n' },
    { path: 'src/main.ts', status: 'M', patch: 'diff --git a/src/main.ts b/src/main.ts\nindex 1..2 100644\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1,4 +1,5 @@\n import { x } from "./x"\n-const a = 1\n+const a = 2\n+import { hello } from "./hello"\n console.log(a)\n' },
    { path: 'assets/logo.png', status: 'M', binary: true },
  ],
}
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main', mergeInto: '/old', qa: 'pnpm test' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }

type Scenario = { cards?: typeof CARDS; tasks?: unknown[]; inbox?: unknown[]; sessions?: Record<string, unknown>[]; config?: unknown }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ diff, config, term }) => {
    let raw: string | null = null
    try { raw = localStorage.getItem('e2e.thin') } catch { /* */ }
    if (!raw) return // inert unless this test set it (the fixture clears localStorage)
    const sc = JSON.parse(raw) as { agentId: string; entries: unknown[]; sessions: any[]; tasks: unknown[]; inbox: unknown[]; config?: unknown }
    const w = window as any
    w.__acts = []; w.__puts = []
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${sc.agentId}/transcript`) return json({ entries: sc.entries })
      const wa = path.match(/^\/api\/widgets\/([^/]+)\/action$/)
      if (wa) { w.__acts.push({ id: wa[1], body: JSON.parse(String(init?.body ?? '{}')) }); await new Promise((r) => setTimeout(r, 250)); return json({ ok: true }) }
      if (path === '/api/tasks') return json(sc.tasks)
      if (path === '/api/inbox') return json({ items: sc.inbox, unread: sc.inbox.length })
      if (/^\/api\/inbox\/[^/]+\/read$/.test(path)) return json({ ok: true })
      if (path === '/api/coding/terminals') return json([])
      if (path === '/api/claude-code/sessions') return json(sc.sessions)
      if (path === '/api/claude-code/config') { if (init?.method === 'PUT') w.__puts.push(JSON.parse(String(init.body))); return json(sc.config ?? config) }
      if (/^\/api\/claude-code\/repos\/[^/]+\/branches$/.test(path)) return json({ branches: ['origin/develop', 'origin/main'] })
      const m = path.match(/^\/api\/claude-code\/sessions\/([^/]+)(?:\/(\w+))?$/)
      if (m) {
        const s = sc.sessions.find((x) => x.id === m[1])
        if (m[2] === 'diff') return json(diff)
        if (s && m[2] === 'term') { const after = Number(new URL(url, location.href).searchParams.get('after')) || 0; return json({ text: after ? '' : term, next: term.length, reset: false, source: 'log' }) }
        if (s && !m[2]) return json(s)
      }
      return orig(input, init)
    }
  }, { diff: DIFF, config: CONFIG, term: 'Claude Code log line one\r\nClaude Code log line two\r\n' })
})
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { try { localStorage.removeItem('e2e.thin'); await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } }).catch(() => {})
})

async function load(page: Page, env: { throwaway: string; url: string; token: string }, sc: Scenario = {}) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const cards = sc.cards ?? []
  const entries = cards.map((c, i) => ({
    seq: i + 1, updatedSeq: i + 1, entryId: `thin-${c.key}`, agentId: env.throwaway, sessionId, createdAt: NOW() + i,
    body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: c.state, fallback: `Coding "${c.title}" · api · cc/${c.key}`, data: c.data },
  }))
  const sessions = sc.sessions ?? cards.map((c) => session(env.throwaway, c.key, c.title))
  await page.evaluate((v) => localStorage.setItem('e2e.thin', JSON.stringify(v)), { agentId: env.throwaway, entries, sessions, tasks: sc.tasks ?? [], inbox: sc.inbox ?? [], config: sc.config })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${env.throwaway}"]`).click()
}
const acts = (page: Page) => page.evaluate(() => (window as any).__acts as { id: string; body: Record<string, unknown> }[])
const wg = (page: Page, title: string) => page.locator('.wg').filter({ hasText: title })
const more = async (c: Locator) => { await c.locator('.cc-more > summary').click() }
const opened = (env: { app: { evaluate: (f: () => unknown) => Promise<unknown> } }) => env.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened) as Promise<string[]>
async function stubOpen(env: { app: { evaluate: (f: (a: { shell: { openExternal: (u: string) => Promise<void> } }) => void) => Promise<unknown> } }) {
  await env.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[]; __real?: unknown }
    g.__opened = []; g.__real = g.__real ?? shell.openExternal
    shell.openExternal = async (u: string) => { g.__opened.push(u) }
  })
}
async function restoreOpen(env: { app: { evaluate: (f: (a: { shell: { openExternal: unknown } }) => void) => Promise<unknown> } }) {
  await env.app.evaluate(({ shell }) => { const g = globalThis as unknown as { __real?: unknown }; if (g.__real) shell.openExternal = g.__real })
}
/** Screenshots land in test-results/screenshots/thin-coding/ (copied to shots/thin-coding/ by the runner of this PR). */
const sfx = (size: { width: number }) => (size.width < 1000 ? '-small' : '')
const snap = async (l: Locator | Page, name: string, theme: string, size: { width: number }) => { await (l as Locator).screenshot({ path: shotPath('thin-coding', `${name}-${theme}${sfx(size)}.png`) }) }

test('the card shows only its current phase: one chip word, the right sections and one primary action', async ({ page, env, theme, size }) => {
  await load(page, env, { cards: CARDS })
  await expect(page.locator('.wg')).toHaveCount(CARDS.length, { timeout: 20_000 })
  const chip = (t: string) => wg(page, t).locator('.wg-chip').first()
  const btn = (t: string, name: string | RegExp) => wg(page, t).getByRole('button', { name, exact: typeof name === 'string' })
  const shot = (key: string, t: string) => snap(wg(page, t), `card-${key}`, theme, size)

  // Running: step, ticking clock, Stop, a labelled steer input. Nothing measured.
  const run = wg(page, 'Add hello route')
  await expect(chip('Add hello route')).toHaveText('Running')
  await expect(run).toContainText('api · cc/running')
  await expect(run).toContainText('Editing src/hello.ts')
  const clock = () => run.locator('.tnum').textContent() // not innerText: an offscreen transcript row has no layout in a short window
  const t0 = await clock()
  expect(t0).toMatch(/^\d\d:\d\d$/)
  await expect.poll(clock, { timeout: 5000 }).not.toBe(t0)
  await expect(btn('Add hello route', 'Stop')).toBeVisible()
  await expect(run.getByRole('textbox', { name: 'Tell it something' })).toHaveAttribute('placeholder', 'Tell it something')
  await expect(run).not.toContainText('Measured')
  await shot('running', 'Add hello route')

  // Needs you, approval: first lines of the command, Approve primary, Deny.
  const ap = wg(page, 'Fix flaky test')
  await expect(chip('Fix flaky test')).toHaveText('Needs you')
  await expect(ap).toContainText('Run npm test?')
  await expect(ap).toContainText('npm test -- --run')
  await expect(ap).toContainText('then cat results.json')
  await expect(ap).not.toContainText('a third line')
  await expect(btn('Fix flaky test', 'Approve')).toHaveClass(/primary/)
  await expect(btn('Fix flaky test', 'Deny')).not.toHaveClass(/primary/)
  await shot('approve', 'Fix flaky test')
  // Needs you, question or terminal prompt: one Answer.
  for (const [k, t] of [['question', 'Pick a base branch'], ['terminal', 'Trust the folder']] as const) {
    await expect(chip(t)).toHaveText('Needs you')
    await expect(wg(page, t).locator('.wg-actions > button')).toHaveText(['Answer'])
    await expect(btn(t, 'Approve')).toHaveCount(0)
    await shot(k, t)
  }

  // Ready with a PR: measured facts (labelled), worker's summary (plain text, own label), PR number + checks, Open PR primary, overflow.
  const pr = wg(page, 'Ship the theme tokens')
  await expect(chip('Ship the theme tokens')).toHaveText('Ready for review')
  await expect(pr.locator('.cc-facts')).toHaveText('Measured 3 commits · 5 files · +120 −14 · pushed')
  await expect(pr.locator('.cc-summary .cc-label')).toHaveText("Worker's summary")
  await expect(pr.locator('.cc-text')).toContainText('Added a /hello route')
  await expect(pr.locator('.cc-text')).not.toContainText('<script')
  await expect(pr.getByRole('button', { name: 'PR #7' })).toBeVisible()
  await expect(pr).toContainText('checks passed')
  await expect(btn('Ship the theme tokens', 'Open PR')).toHaveClass(/primary/)
  await expect(pr.locator('.wg-actions > button.primary')).toHaveCount(1)
  await shot('ready-pr', 'Ship the theme tokens')
  await more(pr)
  await expect(pr.locator('.cc-menu button')).toHaveText(['Diff', 'Log', 'Refresh', 'Discard'])
  await expect(pr.locator('.cc-menu-row').last()).toContainText('removes its worktree and branch') // clean and pushed: nothing is kept
  const box = (await pr.boundingBox())!
  await page.screenshot({ path: shotPath('thin-coding', `card-ready-pr-menu-${theme}${sfx(size)}.png`), clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 150), width: box.width + 16, height: box.height + 158 } })
  await page.mouse.click(5, 5) // a click elsewhere closes it
  await expect(pr.locator('.cc-menu')).toBeHidden()

  // Ready, branch only: the plain no-remote sentence, Open diff primary, no duplicate Diff in the menu.
  const br = wg(page, 'Refactor the paging code')
  await expect(br.locator('.cc-note').first()).toHaveText('No remote: work is on branch cc/branch only.')
  await expect(br.locator('.cc-facts')).toContainText('2 commits · 3 files · +40 −9 · not pushed · uncommitted changes')
  await expect(btn('Refactor the paging code', 'Open diff')).toHaveClass(/primary/)
  await expect(btn('Refactor the paging code', 'Open PR')).toHaveCount(0)
  await shot('ready-branch', 'Refactor the paging code')
  await more(br)
  await expect(br.locator('.cc-menu button')).toHaveText(['Log', 'Refresh', 'Discard'])
  await expect(br.locator('.cc-menu-row').last()).toContainText('Kept, not deleted: the uncommitted changes in the worktree and 2 unpushed commits on cc/branch')
  await page.mouse.click(5, 5)

  // Finished without changes: the summary and nothing else.
  const nc = wg(page, 'Look into the slow test')
  await expect(chip('Look into the slow test')).toHaveText('Finished without changes')
  await expect(nc).toContainText('Nothing needed changing')
  await expect(nc.locator('button')).toHaveCount(0)
  await expect(nc).not.toContainText('Measured')
  await shot('nochanges', 'Look into the slow test')

  // Failed: the error and Resume (primary). Stopped: Resume. Done: the PR line, nothing else.
  const fl = wg(page, 'Migrate the config file')
  await expect(chip('Migrate the config file')).toHaveText('Failed')
  await expect(fl.locator('.cc-error')).toHaveText('Claude Code exited with code 1 while reading the config.')
  await expect(btn('Migrate the config file', 'Resume')).toHaveClass(/primary/)
  await shot('failed', 'Migrate the config file')
  await expect(chip('Try the experimental flag')).toHaveText('Stopped')
  await expect(btn('Try the experimental flag', 'Resume')).toBeVisible()
  await shot('stopped', 'Try the experimental flag')
  const dn = wg(page, 'Bump the SDK')
  await expect(chip('Bump the SDK')).toHaveText('Done')
  await expect(dn).toContainText('PR #7 merged')
  await expect(dn.locator('button')).toHaveCount(0)
  await expect(dn).not.toContainText('should not show')
  await shot('done', 'Bump the SDK')
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined()
  // Cost and turns are Dev mode only.
  await expect(page.locator('.wg').filter({ hasText: '$0.42' })).toHaveCount(0)
})

test('card actions: approve and deny post their action, Stop, Resume, steer, refresh, a two-click Discard, Open PR', async ({ page, env }) => {
  await load(page, env, { cards: CARDS })
  await expect(page.locator('.wg')).toHaveCount(CARDS.length, { timeout: 20_000 })
  await stubOpen(env)
  try {
    const last = async () => (await acts(page)).at(-1)
    const ap = wg(page, 'Fix flaky test')
    await ap.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-approve', body: { action: 'approve' } })
    await expect(ap.getByRole('button', { name: 'Deny', exact: true })).toBeEnabled() // the frame re-enables after the action settles
    await ap.getByRole('button', { name: 'Deny', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-approve', body: { action: 'deny' } })

    const run = wg(page, 'Add hello route')
    const box = run.getByRole('textbox', { name: 'Tell it something' })
    await box.fill('use the new API')
    await box.press('Enter')
    await expect.poll(last).toEqual({ id: 'thin-running', body: { action: 'steer', input: { text: 'use the new API' } } })
    await expect(box).toHaveValue('') // cleared once sent
    await run.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-running', body: { action: 'stop' } })

    await wg(page, 'Migrate the config file').getByRole('button', { name: 'Resume', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-failed', body: { action: 'resume' } })

    const pr = wg(page, 'Ship the theme tokens')
    await pr.getByRole('button', { name: 'Open PR', exact: true }).click()
    await expect.poll(() => opened(env)).toEqual([PR.url])
    await pr.getByRole('button', { name: 'PR #7', exact: true }).click()
    await expect.poll(() => opened(env)).toEqual([PR.url, PR.url])
    await more(pr)
    await pr.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-pr', body: { action: 'refresh' } })
    const n = (await acts(page)).length
    await more(pr) // choosing an item closes the popover
    await pr.getByRole('button', { name: 'Discard', exact: true }).click() // first click only arms
    await expect(pr.getByRole('button', { name: 'Discard?', exact: true })).toBeVisible()
    expect((await acts(page)).length).toBe(n)
    await pr.getByRole('button', { name: 'Discard?', exact: true }).click()
    await expect.poll(last).toEqual({ id: 'thin-pr', body: { action: 'discard' } })
  } finally { await restoreOpen(env) }
})

test('Diff and Log open on demand in the side viewer; the diff is read-only per-file patches', async ({ page, env, theme, size }) => {
  await load(page, env, { cards: CARDS })
  await expect(page.locator('.wg')).toHaveCount(CARDS.length, { timeout: 20_000 })
  await expect(page.locator('.side-panel')).toHaveCount(0)
  const br = wg(page, 'Refactor the paging code')
  await br.getByRole('button', { name: 'Open diff', exact: true }).click()
  const panel = page.locator('.side-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByRole('tab', { name: /Diff · Refactor the paging code/ })).toBeVisible()
  await expect(panel.getByLabel('Diff')).toContainText('3 files against origin/main')
  await expect(panel.locator('.cd-path')).toHaveText(['src/hello.ts', 'src/main.ts', 'assets/logo.png'])
  await expect(panel.locator('.cd-file').first().locator('.cd-count')).toHaveText('+3 −0')
  await expect(panel.locator('.cd-file').nth(1).locator('.cd-count')).toHaveText('+2 −1')
  await expect(panel.locator('.cd-line.add').first()).toContainText('export const hello')
  await expect(panel.locator('.cd-line.del').first()).toContainText('const a = 1')
  await expect(panel.getByText('Binary file.')).toBeVisible()
  await expect(panel.locator('textarea, input, [contenteditable="true"]')).toHaveCount(0) // read-only
  await snap(panel, 'viewer-diff', theme, size)

  // Log: the existing terminal view for the session (the pty or the event log).
  await more(wg(page, 'Refactor the paging code'))
  await wg(page, 'Refactor the paging code').getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Log · Refactor the paging code/ })).toBeVisible()
  await expect(page.locator('.side-panel').getByTestId('code-term')).toBeVisible()
  await expect.poll(() => page.locator('.side-panel .xterm').count()).toBeGreaterThan(0)
  await page.waitForTimeout(600)
  await snap(page.locator('.side-panel'), 'viewer-log', theme, size)

  // A terminal prompt's Answer goes to the Log; a PR card's overflow Diff opens that task's diff.
  await wg(page, 'Trust the folder').getByRole('button', { name: 'Answer', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Log · Trust the folder/ })).toBeVisible()
  const pr = wg(page, 'Ship the theme tokens')
  await more(pr)
  await pr.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Diff · Ship the theme tokens/ })).toBeVisible()
})

test('Inbox: coding items show the shared state chip, the task title, the PR action, and open the card', async ({ page, env, theme, size }) => {
  const item = (id: string, kind: string, revision: string, title: string, summary: string, extra: Record<string, unknown> = {}) => ({
    id: `code:${id}`, pluginId: 'claude-code', agentId: env.throwaway, kind, title, summary, createdAt: NOW() - 60_000, actionable: true, href: `chat/${env.throwaway}?entry=thin-${id}`, revision, read: false, archived: false, ...extra,
  })
  const inbox = [
    item('approve', 'question', 'needs_you', 'Needs you: Fix flaky test', 'api · cc/approve. Run npm test?'),
    item('pr', 'result', 'ready', 'Ready for review: Ship the theme tokens', `api · cc/pr. PR ${PR.url} (open). Measured: 3 commits ahead of origin/main, 5 files changed (+120 −14), pushed, working tree clean`, { actions: [{ id: 'pr', label: 'Open pull request', style: 'primary', url: PR.url }] }),
    item('failed', 'result', 'failed', 'Failed: Migrate the config file', 'api · cc/failed. Claude Code exited with code 1.'),
  ]
  await load(page, env, { cards: CARDS, inbox })
  await stubOpen(env)
  try {
    await page.getByRole('button', { name: 'Inbox' }).first().click()
    // The worker's server is shared by every spec in the batch, and the Inbox also shows live pushes from it (a routine, an approval another spec left): count only this spec's three items.
    const mine = { hasText: /Fix flaky test|Ship the theme tokens|Migrate the config file/ }
    const rows = page.locator('.inbox-row').filter(mine)
    await expect(rows).toHaveCount(3)
    const row = (t: string) => rows.filter({ hasText: t })
    await expect(row('Fix flaky test').locator('.badge')).toHaveText('Needs you')
    await expect(row('Ship the theme tokens').locator('.badge')).toHaveText('Ready for review')
    await expect(row('Migrate the config file').locator('.badge')).toHaveText('Failed')
    await expect(row('Ship the theme tokens').locator('.item-title')).toHaveText('Throwaway: Ship the theme tokens') // no "Ready for review:" prefix: the chip says it
    await expect(page.locator('section[aria-label="Needs you"] .inbox-row').filter(mine)).toHaveCount(1)
    await expect(page.locator('section[aria-label="Results"] .inbox-row').filter(mine)).toHaveCount(2)
    await snap(page.locator('.page'), 'inbox', theme, size)
    await row('Ship the theme tokens').getByRole('button', { name: 'Open pull request' }).click()
    await expect.poll(() => opened(env)).toEqual([PR.url])
    // Open goes to the chat where the card lives.
    await row('Fix flaky test').getByRole('button', { name: 'Open', exact: true }).click()
    await expect(wg(page, 'Fix flaky test')).toBeVisible({ timeout: 10_000 })
  } finally { await restoreOpen(env) }
})

for (const dev of [false, true]) {
  test(`the Coding tab is gone, and coding tasks are not rows in Background workers or Terminal sessions (${dev ? 'Dev mode' : 'normal mode'})`, async ({ page, env }) => {
    const task = { id: 'w1', agentId: env.throwaway, kind: 'cli', title: 'Add hello route', status: 'running', startedAt: NOW() - 60_000, handle: 'claude-code:s-running' }
    await load(page, env, { cards: CARDS.slice(0, 1), tasks: [task] })
    if (dev) await page.evaluate(() => (window as any).desktop.setDevMode(true))
    await expect(page.locator('.wg')).toHaveCount(1, { timeout: 20_000 })
    await page.getByRole('button', { name: 'Show side panel' }).click()
    const pane = page.getByRole('complementary', { name: 'Bot panel' })
    await expect(pane.getByRole('tab', { name: 'Details' })).toBeVisible()
    await page.waitForTimeout(1500) // past the old sessions poll
    await expect(pane.getByRole('tab', { name: /Coding/ })).toHaveCount(0)
    await expect(pane.getByRole('heading', { name: 'Background workers' })).toHaveCount(0)
    await expect(pane.locator('.session-card').filter({ hasText: 'Add hello route' })).toHaveCount(0)
    await expect(pane.getByText('Add hello route')).toHaveCount(0)
    await pane.getByRole('tab', { name: 'Computer' }).click()
    await expect(pane.getByTestId('coding-terminals')).toHaveCount(0)
    await expect(pane.getByRole('tab', { name: 'Coding' })).toHaveCount(0)
    await expect(pane.getByRole('tab')).toHaveText(['Details', 'Library', 'Computer', 'Context'])
  })
}

test('Settings › Claude Code: Base branch is a select of the repo branches; the dead Merge into and QA command fields are gone', async ({ page, env }) => {
  await load(page, env, {})
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Claude Code/ }).click()
  const base = page.getByLabel('Base branch')
  await expect(base).toBeVisible()
  await expect(base).toHaveJSProperty('tagName', 'SELECT')
  await expect(base.locator('option')).toHaveText(['origin/main', 'origin/develop'])
  await expect(base).toHaveValue('origin/main')
  await expect(page.getByLabel('Merge into')).toHaveCount(0)
  await expect(page.getByLabel('QA command')).toHaveCount(0)
})

test('Settings › Claude Code: File edits is a select that saves permissionMode; the card says edits are auto-approved', async ({ page, env, theme, size }) => {
  await load(page, env, { cards: [card('auto', 'Add hello route', { phase: 'running', state: 'running', live: true, step: 'Editing src/hello.ts', editsAuto: true }), card('plain', 'Plain task', { phase: 'running', state: 'running', live: true })] })
  await expect(page.locator('.wg')).toHaveCount(2, { timeout: 20_000 })
  const LINE = 'File edits auto-approved in this worktree'
  await expect(wg(page, 'Add hello route')).toContainText(LINE)
  await expect(wg(page, 'Plain task')).not.toContainText(LINE)
  await snap(wg(page, 'Add hello route'), 'card-edits-auto', theme, size)
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Claude Code/ }).click()
  const sel = page.getByLabel('File edits')
  await expect(sel).toHaveJSProperty('tagName', 'SELECT')
  await expect(sel).toHaveValue('ask')
  await expect(sel.locator('option')).toHaveText(['Ask for each edit (default)', 'Auto-approve in the task worktree (off by default)'])
  await expect(page.getByText(/still ask\./)).toContainText('.env*, package.json, lockfiles, scripts/, Makefile')
  await sel.selectOption('edits')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__puts.length)).toBe(1)
  const body = await page.evaluate(() => (window as any).__puts[0])
  expect(body.repos[0].permissionMode).toBe('edits')
})
