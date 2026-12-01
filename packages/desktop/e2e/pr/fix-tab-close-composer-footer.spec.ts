import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'

// A tab with a very long title keeps its x inside the chip and clickable; the coding composer footer never overlaps (queued message, long branch, cost + context + plan limit).
// The session is STUBBED, as feat-coding-tab-polish.spec.ts.
const SHOTS = process.env.BH_SHOTS ?? '/tmp/fix-tab-close-composer-footer'
const TITLE = 'plans_background_work_for_the_scheduler_with_a_really_really_long_session_title'
const BRANCH = 'feature/plans-background-work-for-the-scheduler-with-an-extremely-long-branch-name'

const stubSession = (page: Page, agentId: string, sessionId: string, state: 'idle' | 'running') => page.addInitScript(({ agentId, sessionId, state, TITLE, BRANCH }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const running = state === 'running'
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: TITLE, prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-haiku-4-5', effort: 'high', branch: BRANCH, state, live: true, step: running ? 'Running tests' : undefined, phase: running ? 'running' : 'no_changes', files: [], costUsd: 11.74, turns: 2, queued: 1, context: { pct: 3, tokens: 6000, max: 200000 }, rateLimit: { status: 'allowed_warning', kind: 'five_hour' }, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, ...(running ? { startedAt: now - 20_000 } : {}) }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state, live: true, phase: session.phase, files: [], filesCount: 0, costUsd: 11.74, turns: 2, queued: 1, context: { pct: 3, tokens: 6000, max: 200000 }, rateLimit: { status: 'allowed_warning', kind: 'five_hour' }, startedAt: now - 200_000 }
  const w = window as unknown as { __modelPosts: unknown[] }
  w.__modelPosts = []
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? [{ seq: 1, at: now - 5000, kind: 'text', text: 'Looking at the scheduler now.' }] : [])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }] }] })
    if (p === '/api/claude-code/sessions/s1/model') { w.__modelPosts.push(JSON.parse(String(init?.body ?? '{}'))); return json({ applied: 'now' }) }
    if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }], live: false, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 31, del: 32, files: 2, base: 'origin/main' } })
    if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [{ port: 24289, pid: 100, process: 'python3.13' }] })
    if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
    if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main', session.branch] })
    if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
    if (p === '/api/claude-code/sessions/s1/shells') return json([])
    if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
    if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
    if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
    return orig(input, init)
  }
}, { agentId, sessionId, state, TITLE, BRANCH })

test('long tab title keeps a visible, clickable x inside the tab; composer footer items never overlap', async ({ page, env, theme, size }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stubSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId, 'running')
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  await setLayout(page, 'full')
  const tag = `${size.width}-${theme}`

  // tab strip: the x of the active chip is fully inside it, not covered, and clicking it is possible (hit test lands on the x)
  const chip = page.locator('.top-rail .bs-tab.on').first()
  const x = chip.locator('.bs-x')
  await expect(x).toBeVisible()
  expect(await x.evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  const [cb, xb] = [(await chip.boundingBox())!, (await x.boundingBox())!]
  expect(xb.width, 'x keeps its 20px').toBeGreaterThanOrEqual(19.5)
  expect(xb.x).toBeGreaterThanOrEqual(cb.x - 0.5)
  expect(xb.x + xb.width).toBeLessThanOrEqual(cb.x + cb.width + 0.5)
  expect(await x.evaluate((e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && e.contains(t) }), 'nothing covers the x').toBe(true)
  await page.screenshot({ path: `${SHOTS}/after-${tag}.png` })

  // composer: queued line sits above the textarea, the footer is one row, items do not overlap, placeholder is short
  await expect(tab.getByLabel('Message to the session')).toHaveAttribute('placeholder', 'Message the session')
  const q = tab.getByTestId('ct-queue')
  await expect(q).toContainText('1 queued')
  const bar = tab.locator('.ct-composer .ct-bar')
  expect((await q.boundingBox())!.y + 1).toBeLessThan((await tab.getByLabel('Message to the session').boundingBox())!.y)
  expect(await bar.locator('[data-testid="ct-queue"]').count(), 'queued is not in the footer').toBe(0)
  const usage = bar.getByTestId('ct-usage')
  const qb = (await q.boundingBox())!
  expect(qb.height, 'queued is one line').toBeLessThan(30)
  const boxes: { n: string; x: number; y: number; w: number; h: number }[] = []
  for (const el of await bar.locator(':scope > *').all()) {
    if (!(await el.isVisible())) continue
    const b = (await el.boundingBox())!
    if (b.width < 1) continue
    boxes.push({ n: (await el.getAttribute('data-testid')) ?? (await el.getAttribute('aria-label')) ?? (await el.getAttribute('class')) ?? '?', x: b.x, y: b.y, w: b.width, h: b.height })
  }
  const bb = (await bar.boundingBox())!
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i]!
    expect(a.x + a.w, `${a.n} stays in the bar`).toBeLessThanOrEqual(bb.x + bb.width + 1)
    for (const c of boxes.slice(i + 1)) expect(a.x + a.w, `${a.n} overlaps ${c.n}`).toBeLessThanOrEqual(c.x + 1)
  }
  if (await usage.isVisible()) await expect(usage).toHaveAttribute('data-status', 'allowed_warning')
  await page.screenshot({ path: `${SHOTS}/after-composer-${tag}.png` })
})
