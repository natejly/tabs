import type { Locator, Page, TestInfo } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions, setLayout } from '../stage'

// How the Coding pages look, measured: what waits for the owner is whole and says its question once, lines keep their height, nothing covers a name or a selection,
// and the two message boxes match. Every session, diff, pull request and run is STUBBED at fetch: no engine, no repository, no network.
const cur = '.stage-item:not(.kept)'
const shot = (page: Page, i: TestInfo, name: string) => page.screenshot({ path: shotPath('design-coding', `${name}-${i.project.name}.png`) })

interface Opt { pulls?: 'full' | 'error'; workflows?: boolean }

async function boot(page: Page, env: { url: string; token: string; throwaway: string }, o: Opt = {}) {
  if (o.workflows) {
    const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const now = await (await fetch(`${env.url}/api/settings`, { headers: h })).json() as Record<string, unknown>
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...now, workflowsEnabled: true }) })
  }
  await page.addInitScript(({ agentId, o }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now(), m = 60_000
    const S = (id: string, title: string, x: Record<string, unknown>) => ({ agentId, repoId: 'harbor', cwd: '/work/harbor', prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-opus-5-6', effort: 'high', files: [], costUsd: 0.1, turns: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, state: 'stopped', live: false, phase: 'done', id, title, branch: `work/${id}`, createdAt: now - 60 * m, startedAt: now - 50 * m, ...x })
    const cmd = 'pnpm install && pnpm build'
    const list = [
      S('ask', 'Upgrade the build', { state: 'waiting', live: true, phase: 'needs_you', waiting: { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', detail: cmd, command: cmd } }),
      S('plan', 'Plan the move to events', { state: 'waiting', live: true, phase: 'needs_you', waiting: { kind: 'approval', approvalId: 'p1', toolUseId: 'plan1', title: 'Plan', toolName: 'ExitPlanMode', detail: 'Plan' } }),
      S('question', 'Pick a chart library', { state: 'waiting', live: true, phase: 'needs_you', waiting: { kind: 'question', entryId: 'q1', title: 'Claude Code: Charts' } }),
      S('run', 'Move the tide table', { state: 'running', live: true, phase: 'running', step: 'Running tests' }),
      S('done', 'Show prices with tax', { pinnedAt: now, linkedPrs: [{ url: 'https://github.com/harbor/harbor/pull/482', number: 482, state: 'open', checks: 'passed', title: 'Show prices with tax' }] }),
    ]
    const PLAN = '## Move to events\n\n1. Add an events table.\n2. Publish two events from the writers.\n3. Read the feed in the page.\n4. Remove the old routes after one release.'
    const ev = (l: Record<string, unknown>[]) => l.map((e, i) => ({ seq: i + 1, at: now - (l.length - i) * 9000, ...e }))
    const events = (id: string) => ev([{ kind: 'note', text: 'Owner: Go on.', from: 'owner', first: true }, { kind: 'text', text: 'I read the code first.' },
      ...(id === 'plan' ? [{ kind: 'tool_use', id: 'plan1', name: 'ExitPlanMode', input: { plan: PLAN } }] : id === 'ask' ? [{ kind: 'tool_use', id: 'u', name: 'Bash', input: { command: cmd } }]
        : id === 'done' ? [{ kind: 'tool_use', id: 'r', name: 'Read', input: { file_path: '/work/harbor/a.ts' } }, { kind: 'tool_result', toolUseId: 'r', tail: 'x', isError: false }, { kind: 'text', text: 'The prices now include tax.' }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 214_000, subtype: 'success' }] : [])])
    const DIFF = [{ path: 'src/tides.ts', status: 'M', patch: "diff --git a/src/tides.ts b/src/tides.ts\nindex 1..2 100644\n--- a/src/tides.ts\n+++ b/src/tides.ts\n@@ -1,6 +1,8 @@\n import { useMemo } from 'react'\n-import { get } from './http'\n+import { client } from './api/client'\n \n export interface Tide { at: string }\n \n+/** Tides for one day. */\n+export const day = 1\n export const last = 2\n" }]
    const pr = (n: number, title: string, x: Record<string, unknown> = {}) => ({ url: `https://github.com/harbor/harbor/pull/${n}`, number: n, title, repo: 'harbor/harbor', author: 'mara-lind', draft: false, state: 'open', updatedAt: new Date(now).toISOString(), createdAt: new Date(now).toISOString(), labels: ['dates'], decision: 'review required', checks: 'passed', additions: 8, deletions: 2, reviewers: ['ida-holm'], mergeable: 'mergeable', ...x })
    const prs = { me: 'mara-lind', review: [], authored: [pr(482, 'Show prices with tax on the booking page', { decision: 'approved' }), pr(476, 'Tide table on the new API', { mergeable: 'conflicting' })], others: [] }
    const detail = { ...prs.authored[0], id: 'PR_1', body: 'Prices include tax.', base: 'main', head: 'work/prices', sha: 'a'.repeat(40), autoMerge: false, mergeState: 'clean', cross: false, maintainerEdits: false, commits: [], reactions: [], checkRuns: [], timeline: [], breakdown: { code: 8, tests: 0, mocks: 0, generated: 0, docs: 0 } }
    const runs = [{ id: 'w1', workflow: 'nightly', version: '3', status: 'waiting', title: 'Sort the new issues', tags: [], startedAt: now - 10 * m, updatedAt: now - m, waiting: { kind: 'ask', text: 'Three issues look like copies of an older one. Close them?', options: ['Close them', 'Leave them open'] } }]
    const cc = '/api/claude-code'
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname, get = (init?.method ?? 'GET').toUpperCase() === 'GET'
      if (p === `${cc}/config` && get) return json({ ...await (await orig(input, init)).json(), repos: [{ id: 'harbor', path: '/work/harbor', label: 'harbor', base: 'main' }] })
      if (p === `${cc}/start-engines` || p === `${cc}/engines`) return json({ engines: [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, efforts: ['low', 'medium', 'high'], models: [{ id: 'claude-opus-5-6', label: 'Opus 5.6', isDefault: true }, { id: 'claude-sonnet-5', label: 'Sonnet 5' }] }] })
      if (p === `${cc}/sessions` && get) return json(u.searchParams.get('archived') ? [] : list)
      if (p === `${cc}/settled`) return json({ rows: [], total: 0 })
      if (p === `${cc}/groups`) return json([])
      const one = /^\/api\/claude-code\/sessions\/([^/]+)(\/.*)?$/.exec(p)
      const s = one && list.find((x) => x.id === one[1])
      if (one && s) {
        const r = one[2] ?? ''
        if (!r) return json(s)
        if (r === '/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
        if (r === '/events') return json(events(s.id).filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
        if (r === '/approval') return json(s.id === 'ask' ? { kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Run a command', intent: 'Install the packages and build once', detail: cmd, command: cmd, status: 'pending', actionHash: 'a'.repeat(64), remember: 'Always allow for this session' } : null)
        if (r === '/question') return json(s.id === 'question' ? { entryId: 'q1', title: 'Claude Code: Charts', questions: [{ id: 'q1', header: 'Charts', question: 'Which one should the fuel page use?', multi: false, options: [{ id: 'o1', label: 'Plain SVG' }, { id: 'o2', label: 'A small one' }] }] } : null)
        if (r === '/details') return json({ machine: 'This laptop', cwd: s.cwd, editors: [], live: s.live, forge: 'github', folderGone: false, branch: s.branch, worktree: true, changes: { add: 8, del: 2, files: 1, base: 'origin/main' } })
        if (r === '/git') return json({ branch: s.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: true, changed: [], changedCount: 1, working: false, hooks: false, upstream: false, ahead: 1, behind: 0, pushed: false, can: {}, next: null })
        if (r === '/ports') return json({ ports: [{ port: 5173, pid: 100, process: 'node' }] })
        if (r === '/lineage') return json({ items: [] })
        if (r === '/branches') return json({ current: s.branch, branches: ['main', s.branch], remote: [] })
        if (r === '/refs') return json({ refs: ['main', s.branch], base: 'origin/main' })
        if (r === '/commits') return json({ commits: [] })
        if (r === '/checkpoints') return json({ turns: [], latest: 0, redo: null })
        if (r === '/rewind-points') return json({ points: [] })
        if (r === '/scripts') return json({ pm: 'pnpm', pmPath: '', scripts: [], baseKnown: true, changed: [] })
        if (r === '/actions') return json({ actions: [], auto: false, live: [] })
        if (r === '/repos') return json({ repos: [] })
        if (r === '/find') return json({ files: [], ranges: [] })
        if (r.startsWith('/diff')) return json({ base: 'origin/main', files: DIFF })
        if (r === '/files') return json({ path: u.searchParams.get('path') ?? '', entries: u.searchParams.get('path') ? [] : [{ name: 'src', path: 'src', kind: 'dir' }, { name: 'README.md', path: 'README.md', kind: 'file', size: 20 }], truncated: false })
        if (r === '/file') return json({ path: 'README.md', size: 8, binary: false, truncated: false, text: '# Harbor', version: 'v1', mtimeMs: now })
        if (/^\/(shells|linked-prs|prs|issues|mentions)/.test(r)) return json([])
        return json(get ? {} : { ok: true })
      }
      if (p === '/api/pulls') return o.pulls === 'error' ? json({ error: 'gh: To get started with GitHub CLI, please run: gh auth login' }, 500) : json(prs)
      if (p === '/api/pulls/view') return json(detail)
      if (p === '/api/pulls/config') return json({ config: { mergeMethod: 'squash', repoMethods: {}, machineId: '', mode: 'act' }, machines: [] })
      if (p === '/api/pulls/options') return json({ labels: [], people: [], teams: [] })
      if (p === '/api/pulls/diff') return json({ files: DIFF })
      if (p === '/api/pulls/review') return json({ sha: 'a'.repeat(40), prId: 'PR_1', threads: [] })
      if (p === '/api/pulls/stack') return json({ stack: null })
      if (p === '/api/pulls/head') return json({ sha: 'a'.repeat(40) })
      if (p === '/api/workflows/servers') return json([{ id: 'this', label: 'This server', online: true, self: true }])
      if (p === '/api/workflows' && get) return json({ enabled: true, folder: '/work/flows', errors: [], modes: {}, definitions: [] })
      if (p === '/api/workflows/triggers') return json([])
      if (p.startsWith('/api/workflows/runs/')) return json({ ...runs[0], journal: [] })
      if (p === '/api/workflows/runs') return json(runs)
      return orig(input, init)
    }
  }, { agentId: env.throwaway, o })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await away(page)
}

/** On a small window the Bot's chat is a drawer over the page: put it away. */
async function away(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  if (await page.locator('.cs-chat.over').count()) await page.keyboard.press('Escape')
  await expect(page.locator('.cs-chat.over')).toHaveCount(0)
}
async function openTab(page: Page, id: string): Promise<Locator> {
  await openSessions(page)
  await page.locator(`${cur} .ss-row[data-session="${id}"]`).first().dispatchEvent('click')
  const tab = page.locator(`${cur} [data-testid="code-session"]`)
  await expect(tab.locator('.ct-composer textarea')).toBeVisible({ timeout: 15_000 })
  await away(page)
  return tab
}
/** A view of a session beside nothing else: Diff, Files. */
async function openView(page: Page, i: TestInfo, view: string) {
  const tab = await openTab(page, 'done')
  if (i.project.name.startsWith('large')) await setLayout(page, 'full')
  await tab.getByTestId('ct-details-toggle').click()
  await page.getByTestId(`ct-view-${view}`).first().click()
}
/** True when a press in the middle and at both ends of the element lands on it. */
const open = (l: Locator) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return [[b.left + b.width / 2, b.top + 3], [b.left + b.width / 2, b.bottom - 3], [b.left + 4, b.top + b.height / 2]].every(([x, y]) => { const h = document.elementFromPoint(x!, y!); return !!h && (e.contains(h) || h.contains(e)) }) })

test.beforeEach(({}, info) => { test.setTimeout(120_000); info.annotations.push({ type: 'allow-console-error', description: '.' }) })

test('approval, plan and question are one card: whole buttons, the same frame, and the question said once', async ({ page, env }, i) => {
  await boot(page, env)
  const looks: string[] = []
  for (const [id, card, title, main] of [['ask', '.approval.pending', '.approval-title', 'Approve'], ['plan', '.ct-plan', '.ct-plan-head > strong', 'Accept'], ['question', '.ct-question', '.ct-q-title', 'Send answer']] as const) {
    const tab = await openTab(page, id)
    const c = tab.locator(`.ct-ask ${card}`)
    await expect(c).toBeVisible({ timeout: 15_000 })
    const b = c.getByRole('button', { name: main })
    await expect.poll(() => open(b), { message: `${main} is whole on screen` }).toBe(true)
    looks.push(await c.evaluate((e, title) => { const s = getComputedStyle(e), t = getComputedStyle(e.querySelector(title)!); return [s.borderColor, s.borderWidth, s.borderRadius, s.padding, s.backgroundColor, t.fontSize, t.fontWeight].join(' | ') }, title))
    const g = await c.evaluate((e, main) => { const l = [...e.querySelectorAll('button')].filter((x) => (x as HTMLElement).offsetParent), b = l.find((x) => (x.textContent ?? '').includes(main))!.getBoundingClientRect(), r = e.getBoundingClientRect(); return { h: Math.round(b.height), gap: Math.round(r.right - b.right), pad: Math.round(parseFloat(getComputedStyle(e).paddingRight)) } }, main)
    expect(g.h).toBe(28)
    expect(Math.abs(g.gap - g.pad), 'the main button sits at the right edge').toBeLessThanOrEqual(2)
    await shot(page, i, `card-${id}`)
  }
  expect(new Set(looks).size, looks.join('\n')).toBe(1)
  const q = page.locator(`${cur} .ct-question`)
  expect((await q.innerText()).split('Which one should the fuel page use?').length - 1).toBe(1)
  await expect(q).not.toContainText('Charts')
  await expect(page.locator(`${cur} .ct-composer textarea`)).toHaveAttribute('placeholder', 'Claude Code reads this after your answer')
})

test('diff: a line that did not change is as tall as one that did, stacked and split', async ({ page, env }, i) => {
  await boot(page, env)
  await openView(page, i, 'diff')
  const v = page.locator('.cd').first()
  await expect(v.locator('.cd-line').first()).toBeVisible({ timeout: 15_000 })
  const spread = (sel: string) => v.locator(sel).evaluateAll((l) => { const h = l.map((e) => e.getBoundingClientRect().height).filter((x) => x > 0); return { n: h.length, by: Math.max(...h) - Math.min(...h), max: Math.max(...h) } })
  const a = await spread('.cd-line')
  expect(a.n).toBeGreaterThan(5); expect(a.by).toBeLessThan(2); expect(a.max).toBeLessThan(30)
  if (!i.project.name.startsWith('large')) return // Split is off in a narrow pane
  await v.getByRole('radio', { name: 'Split' }).click()
  await expect(v.locator('.cd-cell').first()).toBeVisible()
  const b = await spread('.cd-cell')
  expect(b.n).toBeGreaterThan(5); expect(b.max).toBeLessThan(30)
  await shot(page, i, 'diff-split')
})

test('diff: an open file\'s arrow points down, and "Viewed" is whole', async ({ page, env }, i) => {
  await boot(page, env)
  await openView(page, i, 'diff')
  const row = page.locator('.cd .cd-file[data-open="true"] .cd-headrow').first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => row.locator('.cd-head svg').evaluate((e) => getComputedStyle(e).transform)).toMatch(/^matrix\(0, 1, -1, 0/)
  const right = await row.evaluate((e) => {
    const word = document.createTreeWalker(e, NodeFilter.SHOW_TEXT, (n) => (n.textContent === 'Viewed' ? 1 : 3)).nextNode()!, r = document.createRange()
    r.selectNodeContents(word)
    return e.getBoundingClientRect().right - r.getBoundingClientRect().right
  })
  expect(right, 'room after the word').toBeGreaterThanOrEqual(8)
})

test('diff: the comment bar stays off the lines it is about', async ({ page, env }, i) => {
  await boot(page, env)
  await openView(page, i, 'diff')
  const line = page.locator('.cd').first().locator('.cd-line.add').first()
  await expect(line).toBeVisible({ timeout: 15_000 })
  const b = (await line.boundingBox())!
  await page.mouse.move(b.x + 60, b.y + 6); await page.mouse.down(); await page.mouse.move(b.x + 200, b.y + 6, { steps: 5 }); await page.mouse.up()
  const bar = page.getByRole('toolbar', { name: 'Review selection' })
  await expect(bar).toBeVisible()
  const g = await bar.evaluate((e) => { const r = e.getBoundingClientRect(), s = getSelection()!.getRangeAt(0).getBoundingClientRect(); return { over: r.top < s.bottom && s.top < r.bottom, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight } })
  expect(g).toEqual({ over: false, inside: true })
  await shot(page, i, 'review-bar')
})

test('Files: one menu in the tree header, and a press on a file opens no new tab', async ({ page, env }, i) => {
  await boot(page, env)
  await openView(page, i, 'files')
  const menu = page.getByRole('button', { name: 'File tree options' })
  await expect(menu).toBeVisible({ timeout: 15_000 })
  const tabs = await page.locator('[role="tab"]').count()
  await page.getByText('README.md', { exact: true }).last().click()
  await expect(page.getByTestId('files-preview')).toContainText('Harbor')
  expect(await page.locator('[role="tab"]').count()).toBe(tabs)
  if (await menu.isVisible()) {
    await menu.click()
    for (const n of ['Show ignored', 'Expand all', 'Collapse all', 'Refresh', 'Hide file tree']) await expect(page.getByRole('menu').getByText(n, { exact: true })).toBeVisible()
    await shot(page, i, 'files-menu')
  }
})

test('the start box and the session box match, and no model name is cut', async ({ page, env }, i) => {
  await boot(page, env)
  const look = (root: Locator) => root.evaluate((e) => {
    const s = (sel: string) => { const x = e.querySelector(sel)!; const c = getComputedStyle(x); return [c.fontSize, c.color, Math.round(x.getBoundingClientRect().height)].join(' ') }
    const c = getComputedStyle(e)
    return { box: [c.borderRadius, c.backgroundColor, c.borderColor].join(' '), text: getComputedStyle(e.querySelector('textarea')!).fontSize, send: Math.round(e.querySelector('.cshell-send')!.getBoundingClientRect().width), mode: s('.cshell-perm'), model: s('.cshell-model') }
  })
  const start = page.locator(`${cur} .ncs-card`)
  await expect(start).toBeVisible()
  await page.waitForTimeout(500) // its background fades in
  const a = await look(start)
  await start.getByRole('button', { name: /^Model:/ }).click()
  const pick = page.getByRole('dialog', { name: 'Choose the model' })
  for (const n of ['Opus 5.6', 'Sonnet 5']) expect(await pick.getByRole('option', { name: n }).locator('.mp-opt-name').evaluate((e) => e.scrollWidth <= e.clientWidth), `${n} is readable`).toBe(true)
  await shot(page, i, 'start-models')
  await page.keyboard.press('Escape')
  const tab = await openTab(page, 'done')
  await expect.poll(() => look(tab.locator('.ct-composer.cshell'))).toEqual(a)
  const run = await openTab(page, 'run')
  await expect(run.locator('.ct-composer textarea')).toHaveAttribute('placeholder', 'Message Claude Code')
})

test('Details: one left edge, one column of buttons at the right, and the pull request named once', async ({ page, env }, i) => {
  await boot(page, env)
  const tab = await openTab(page, 'done')
  await tab.getByTestId('ct-details-toggle').click()
  const d = page.getByTestId('code-details')
  await expect(d.getByTestId('dp-server')).toBeVisible({ timeout: 15_000 })
  const g = await d.evaluate((e) => {
    const card = e.querySelector('.dp-card')!.getBoundingClientRect()
    const left = (sel: string) => { const x = e.querySelector(sel)!; const r = document.createRange(); r.selectNodeContents(x); return Math.round((x.tagName === 'svg' ? x : r).getBoundingClientRect().left - card.left) }
    const mid = (sel: string) => { const b = e.querySelector(sel)!.getBoundingClientRect(); return Math.round(card.right - (b.left + b.width / 2)) }
    return { left: [left('[data-testid="dp-state"]'), left('[data-testid="dp-fork"] svg'), left('#dp-h-goal'), left('[data-testid="dp-server"] svg')], right: [mid('[data-testid="dp-server-stop"] svg'), mid('.dp-chev svg')] }
  })
  expect(Math.max(...g.left) - Math.min(...g.left), JSON.stringify(g)).toBeLessThanOrEqual(2)
  expect(Math.max(...g.right) - Math.min(...g.right), JSON.stringify(g)).toBeLessThanOrEqual(1)
  // with no goal the section is one line: its name, "No goal", and Set goal at the right
  const [name, none, set] = await Promise.all(['#dp-h-goal', '[data-testid="dp-goal-none"]', '[data-testid="dp-goal-set"]'].map(async (sel) => (await d.locator(sel).boundingBox())!))
  for (const b of [none!, set!]) expect(Math.abs(b.y + b.height / 2 - (name!.y + name!.height / 2))).toBeLessThanOrEqual(2)
  expect(set!.x).toBeGreaterThan(none!.x)
  expect((await d.innerText()).split('PR #482').length - 1).toBe(1)
  await expect(d).not.toContainText('Machine load is fine')
  await shot(page, i, 'details')
})

test('small targets are at least 24 pixels', async ({ page, env }, i) => {
  await boot(page, env)
  const tab = await openTab(page, 'done')
  const fold = tab.locator('.tl-foldbtn').first()
  await expect(fold).toBeVisible()
  expect((await fold.boundingBox())!.height).toBeGreaterThanOrEqual(24)
  if (i.project.name.startsWith('large')) {
    await setLayout(page, 'full')
    const b = (await page.locator(cur).getByTestId('ct-rail-toggle').first().boundingBox())!
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(24)
  }
  const box = tab.locator('.ct-composer textarea')
  await box.fill('/')
  const row = tab.locator('.ct-pick-row[aria-selected="true"]')
  await expect(row).toBeVisible()
  expect(await row.evaluate((e) => getComputedStyle(e).backgroundColor !== getComputedStyle(e.closest('[role="listbox"]')!).backgroundColor)).toBe(true)
  await shot(page, i, 'slash-row')
})

test('pull requests: sign-in in plain words, and one main button on a request', async ({ page, env }, i) => {
  await boot(page, env, { pulls: 'error' })
  await page.locator(cur).getByTestId('sessions-open-pulls').click()
  const pg = page.getByTestId('pulls-page').first()
  await expect(pg.getByText('GitHub is not signed in')).toBeVisible({ timeout: 15_000 })
  await expect(pg.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(pg.getByRole('combobox')).toHaveCount(0) // nothing to filter
  await shot(page, i, 'pulls-error')
})

test('a pull request page: the title is whole, one main button, the rest in More', async ({ page, env }, i) => {
  await boot(page, env)
  await page.locator(cur).getByTestId('sessions-open-pulls').click()
  const pg = page.getByTestId('pulls-page').first()
  await pg.getByText('Show prices with tax on the booking page').first().click()
  const head = pg.locator('.pr-head')
  await expect(head).toBeVisible({ timeout: 15_000 })
  await expect(pg.locator('.ui-btn.primary')).toHaveText(['Merge']) // checks passed and approved: that is the next step, and the only blue one
  expect(await head.locator('.pr-head-name strong').evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().height < 60)).toBe(true)
  const lap = await head.evaluate((e) => { const l = [...e.querySelectorAll('button')].map((b) => b.getBoundingClientRect()); return l.some((a, i) => l.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)) })
  expect(lap, 'no button over another').toBe(false)
  await head.getByRole('button', { name: /^More/ }).click()
  await expect(page.getByRole('menuitem', { name: /Convert to draft/ })).toBeVisible()
  await shot(page, i, 'pull')
})

test('workflows: a waiting run shows its whole question and both answers', async ({ page, env }, i) => {
  await boot(page, env, { workflows: true })
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Open workflows')
  await page.getByRole('option', { name: /Open workflows/ }).first().click()
  await away(page)
  const row = page.locator('.wf-row').first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  for (const n of ['Close them', 'Leave them open']) expect(await row.getByRole('button', { name: n }).evaluate((b) => { const r = b.closest('.wf-row')!.getBoundingClientRect(), x = b.getBoundingClientRect(); return x.right <= r.right + 1 && x.bottom <= r.bottom + 1 && x.left >= r.left - 1 })).toBe(true)
  expect(await row.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  await shot(page, i, 'workflows')
})

test('session list: the pin sits in its row, and the search ring goes round icon and words', async ({ page, env }, i) => {
  await boot(page, env)
  const row = page.locator(`${cur} .ss-row[data-session="done"]`).first()
  await expect(row).toBeVisible()
  const g = await row.evaluate((e) => { const p = e.querySelector('.ss-pinned')!.getBoundingClientRect(), t = e.querySelector('.item-title')!.getBoundingClientRect(); return Math.abs(p.top + p.height / 2 - (t.top + t.height / 2)) })
  expect(g, 'the pin is on the title line').toBeLessThanOrEqual(3)
  const find = page.locator(`${cur} .ss-find`)
  await find.getByRole('searchbox').focus()
  await page.keyboard.type('tide')
  expect(await find.evaluate((e) => getComputedStyle(e).outlineStyle !== 'none' || getComputedStyle(e).boxShadow !== 'none')).toBe(true)
  expect(await find.evaluate((e) => !!e.querySelector('svg'))).toBe(true)
  await shot(page, i, 'search')
})
