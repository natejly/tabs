import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The main agent's running step shimmers in the coding transcript (the Bot chat's .shimmer): only the live row, only while it runs,
// not for subagents, not under reduced motion, not while an approval waits. Stubbed session. SHOT_DIR receives light/dark screenshots.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const owner: Ev = { kind: 'note', text: 'Owner: run the tests', from: 'owner', first: true }
const bash = (id: string): Ev => ({ kind: 'tool_use', id, name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } })
const read = (id: string, file: string): Ev => ({ kind: 'tool_use', id, name: 'Read', input: { file_path: file } })
const done = (id: string): Ev => ({ kind: 'tool_result', toolUseId: id, tail: 'ok', isError: false })

async function boot(page: any, env: any, o: { events: Ev[]; state?: 'running' | 'waiting' | 'idle' }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const state = o.state ?? 'idle'
    const ev: any[] = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = state === 'waiting' ? { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf node_modules && pnpm install --frozen-lockfile && pnpm build', detail: 'In /repo\nrm -rf node_modules && pnpm install --frozen-lockfile && pnpm build' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state, live: state !== 'idle', step: state === 'running' ? 'Running tests' : undefined, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: state === 'waiting' ? 'waiting' : 'running', live: true, phase: state === 'waiting' ? 'needs_you' : 'running', // the chat card is the way in; the tab's own session record below carries the real state
     step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 60_000, ...(waiting ? { waiting } : {}) }
    ;(window as any).__ccEv = ev; ;(window as any).__ccNow = now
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
const shot = async (page: any, tab: any, name: string, info: any) => { if (SHOTS) await tab.getByTestId('tl-live').screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }
const anim = (loc: any) => loc.evaluate((el: Element) => getComputedStyle(el).animationName)

test('the running step shimmers after a beat and stops the instant its result arrives', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [owner, { kind: 'text', text: 'Looking.' }, read('r1', '/repo/a.ts'), done('r1'), bash('b1')], state: 'running' })
  const label = tab.getByTestId('tl-live').locator('.tl-label')
  await expect(label).toContainText('Run the tests', { timeout: 15_000 })
  await expect(label).toHaveClass(/shimmer/, { timeout: 5_000 })
  expect(await anim(label)).toContain('shimmer-text')
  await expect(tab.locator('.shimmer')).toHaveCount(1) // only the live row animates
  await shot(page, tab, 'live-shimmer', info)
  await page.evaluate(() => { const ev = (window as any).__ccEv; ev.push({ seq: ev.length + 1, at: Date.now(), kind: 'tool_result', toolUseId: 'b1', tail: 'ok', isError: false }) })
  await expect(tab.locator('.shimmer')).toHaveCount(0, { timeout: 15_000 }) // the result landed: plain
})

test('the shimmer starts about 150ms after the row appears, not with it', async ({ page, env }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    const t: Record<string, number> = {}
    ;(window as any).__t = t
    new MutationObserver(() => {
      const l = document.querySelector('[data-testid="tl-live"] .tl-label')
      if (l && t.row === undefined) t.row = performance.now()
      if (l?.classList.contains('shimmer') && t.shimmer === undefined) t.shimmer = performance.now()
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  const tab = await boot(page, env, { events: [owner, bash('b1')], state: 'running' })
  await expect(tab.getByTestId('tl-live').locator('.tl-label.shimmer')).toBeVisible({ timeout: 15_000 })
  const t = await page.evaluate(() => (window as any).__t as { row: number; shimmer: number })
  expect(t.shimmer - t.row).toBeGreaterThanOrEqual(140)
})

test('subagent rows never shimmer', async ({ page, env }) => {
  test.setTimeout(90_000)
  const task: Ev = { kind: 'tool_use', id: 'A', name: 'Task', input: { subagent_type: 'researcher', description: 'Research rows', prompt: 'p' } }
  const kid: Ev = { kind: 'tool_use', id: 'a1', name: 'Read', input: { file_path: '/repo/x.ts' }, agent: 'researcher', parent: 'A' }
  const tab = await boot(page, env, { events: [owner, task, kid], state: 'running' })
  const card = tab.getByTestId('tl-agent')
  await expect(card).toContainText('Research rows', { timeout: 15_000 })
  await page.waitForTimeout(600)
  await expect(tab.locator('.shimmer')).toHaveCount(0)
})

test('reduced motion: static muted text, no animation', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const tab = await boot(page, env, { events: [owner, bash('b1')], state: 'running' })
  const label = tab.getByTestId('tl-live').locator('.tl-label')
  await expect(label).toHaveClass(/shimmer/, { timeout: 15_000 })
  expect(await anim(label)).toBe('none')
  expect(await label.evaluate((el: Element) => getComputedStyle(el).webkitTextFillColor)).not.toBe('rgba(0, 0, 0, 0)')
  await shot(page, tab, 'live-reduced', info)
})

test('an approval waiting for the step pauses the shimmer', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events: [owner, read('r1', '/repo/a.ts'), done('r1'), bash('b1')], state: 'waiting' })
  await expect(tab.getByRole('group', { name: 'Approval: Bash' })).toBeVisible({ timeout: 15_000 }) // the approval card is the focus
  await page.waitForTimeout(600)
  await expect(tab.locator('.shimmer')).toHaveCount(0)
})
