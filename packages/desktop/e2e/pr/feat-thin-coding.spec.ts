import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { shotPath } from '../shot'
import { openSettingsPage } from '../settingsNav'
import { PANE, openStagePanel, panelNames, showChat } from '../stage'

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
      if (path === `/api/agents/${sc.agentId}/box`) return json({ state: 'running', provider: 'fake', label: 'Fake' }) // the Computer tab needs a computer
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
const more = async (c: Locator) => { await showChat(c.page()); await c.locator('.cc-more > summary').click() }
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

test('Settings › Claude Code: Base branch is a select of the repo branches; the dead Merge into and QA command fields are gone', async ({ page, env }) => {
  await load(page, env, {})
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Coding')
  const base = page.getByLabel('Base branch')
  await expect(base).toBeVisible()
  await expect(base).toHaveJSProperty('tagName', 'SELECT')
  await expect(base.locator('option')).toHaveText(['origin/main', 'origin/develop'])
  await expect(base).toHaveValue('origin/main')
  await expect(page.getByLabel('Merge into')).toHaveCount(0)
  await expect(page.getByLabel('QA command')).toHaveCount(0)
})

test('Settings › Coding: File edits is a select that saves permissionMode', async ({ page, env, theme, size }) => {
  await load(page, env, {})
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Coding')
  await page.locator('.settings-page .code-repo summary', { hasText: 'Project options' }).click()
  const sel = page.getByLabel('File edits')
  await expect(sel).toHaveJSProperty('tagName', 'SELECT')
  await expect(sel).toHaveValue('ask')
  await expect(sel.locator('option')).toHaveText(['Ask for each edit (default)', 'Auto-approve in the task worktree (off by default)'])
  await expect(page.getByText(/still ask\./)).toContainText('.env*, package.json, lockfiles, scripts/, Makefile')
  await sel.selectOption('edits')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn on' }).click() // the card saves itself
  await expect.poll(() => page.evaluate(() => (window as any).__puts.length)).toBe(1)
  const body = await page.evaluate(() => (window as any).__puts[0])
  expect(body.repos[0].permissionMode).toBe('edits')
})
