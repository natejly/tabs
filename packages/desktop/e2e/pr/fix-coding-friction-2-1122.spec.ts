import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding friction pass 2 (1122): Stop, Force stop, failed turns, usage-limit wait, Rewind on an idle session, Sessions list states. Sessions are STUBBED in the page (fetch), so every state is deterministic.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const SHOTS = process.env.SHOT_DIR
type Over = Record<string, unknown>
const tag = (info: { project: { name: string } }) => info.project.name

async function boot(page: any, env: any, o: { over?: Over; others?: Over[]; events?: object[]; dev?: boolean }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as any
    w.__calls = []
    w.__st = { over: o.over ?? {} }
    const base = (id: string, over: any) => ({ id, agentId, repoId: 'r1', cwd: '/repo', title: id === 's1' ? 'Add greeting helper' : `Session ${id}`, prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: `cc/${id}`, state: 'idle', live: true, files: ['a.ts'], costUsd: 0.4, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 9e5, startedAt: now - 9e5, result: { at: now, base: 'origin/main' }, ...over })
    const session = () => base('s1', { phase: 'running', ...w.__st.over })
    const ev = (o.events ?? []).map((e: any, i: number) => ({ seq: i + 1, at: now - (100 - i) * 1000, ...e }))
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [] })
      if (p === '/api/claude-code/sessions') return json([session(), ...(o.others ?? []).map((x: any, i: number) => base(`o${i}`, x))])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/rewind-points') return json({ points: [{ turn: 1, seq: 3, conversation: true }, { turn: 2, seq: 6, conversation: true }] })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/s1', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/^\/api\/claude-code\/sessions\/s1\/(interrupt|stop|resume|resume-now|send)$/.test(p)) { w.__calls.push(`${init?.method ?? 'GET'} ${p.split('/').pop()}${init?.body ? ` ${init.body}` : ''}`); return json({ ok: true, queued: false }) }
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o })
  if (o.dev !== undefined) await page.evaluate((d: boolean) => (window as any).desktop.setDevMode(d), o.dev)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  return { panel: page.getByTestId('sessions-panel'), tab: () => page.getByTestId('code-session') }
}
const open = async (page: any, panel: any) => { await panel.locator('[data-session="s1"]').click(); await expect(page.getByTestId('code-session')).toBeVisible() }
const set = (page: any, over: Over) => page.evaluate((o: Over) => { (window as any).__st.over = o }, over)
const calls = (page: any): Promise<string[]> => page.evaluate(() => (window as any).__calls)
const shot = async (page: any, name: string, info: any) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${tag(info)}.png` }) }

const RUNNING = { phase: 'running', state: 'running', step: 'Running pnpm build' }
const turn = (n: number, k: number) => [
  { kind: 'note', from: 'owner', text: `Owner: change ${n}`, ...(n === 1 ? { first: true } : {}) },
  { kind: 'text', text: `Did change ${n}.` },
  { kind: 'result', costUsd: 0.1 * n, turns: n, durationMs: 1000, subtype: 'success' },
]
void turn

test('a running session has Stop; it interrupts the turn, and /stop is the same while /end ends the session', async ({ page, env }, info) => {
  const { panel } = await boot(page, env, { over: RUNNING, events: [{ kind: 'note', from: 'owner', text: 'Owner: run the build', first: true }, { kind: 'status', state: 'running' }] })
  await open(page, panel)
  const stop = page.getByTestId('ct-stop')
  await expect(stop).toHaveAttribute('aria-label', 'Stop') // an icon button since #1223
  await shot(page, 'running-stop', info)
  await stop.click()
  await expect.poll(() => calls(page)).toContain('POST interrupt')
  expect((await calls(page)).some((c) => c === 'POST stop')).toBe(false) // the session is kept
  await page.getByLabel('Message to the session').fill('/stop'); await page.keyboard.press('Enter')
  await expect.poll(async () => (await calls(page)).filter((c) => c === 'POST interrupt').length).toBeGreaterThan(1)
  await page.getByLabel('Message to the session').fill('/end'); await page.keyboard.press('Enter')
  await expect.poll(() => calls(page)).toContain('POST stop')
})

test('an unconfirmed interrupt turns Stop into Force stop, which kills the session', async ({ page, env }, info) => {
  const { panel } = await boot(page, env, { over: RUNNING })
  await open(page, panel)
  await set(page, { ...RUNNING, step: 'Not responding. Force stop to kill it' })
  const stop = page.getByTestId('ct-stop')
  await expect(stop).toHaveAttribute('aria-label', 'Force stop', { timeout: 15_000 })
  await shot(page, 'force-stop', info)
  await stop.click()
  await expect.poll(() => calls(page)).toContain('POST stop')
})

test('a turn that ended in an error is Failed with a plain cause and a Retry, never Idle or Turn finished', async ({ page, env }, info) => {
  const events = [{ kind: 'note', from: 'owner', text: 'Owner: migrate', first: true }, { kind: 'text', text: 'Trying.' }, { kind: 'result', costUsd: 0.31, turns: 1, durationMs: 1000, subtype: 'error_during_execution', failed: true }]
  const error = 'Claude Code process exited with code 1\nError: ECONNREFUSED api.anthropic.com:443'
  const { panel } = await boot(page, env, { over: { phase: 'running', state: 'idle', error }, events, dev: false })
  await open(page, panel)
  const t = page.getByTestId('code-session')
  await expect(t.locator('.ct-head')).toContainText('Failed')
  await expect(t.locator('.ct-head')).not.toContainText('Idle')
  await expect(page.getByTestId('ct-error')).toHaveText("Couldn't reach the Claude service (connection refused)")
  await expect(t.locator('.ct-turnend.failed')).toHaveText('Failed')
  await shot(page, 'failed-turn', info)
  await t.getByRole('button', { name: 'Retry' }).click()
  await expect.poll(async () => (await calls(page)).some((c) => /^POST send .*Continue\./.test(c))).toBe(true)
})

test('Dev mode keeps the raw error text', async ({ page, env }) => {
  const error = 'Claude Code process exited with code 1\nError: ECONNREFUSED api.anthropic.com:443'
  const { panel } = await boot(page, env, { over: { phase: 'failed', state: 'failed', live: false, error }, dev: true })
  await open(page, panel)
  await expect(page.getByTestId('ct-error')).toContainText('ECONNREFUSED api.anthropic.com:443')
  await expect(page.getByTestId('code-session').getByRole('button', { name: 'Resume' })).toBeVisible()
  await page.evaluate(() => (window as any).desktop.setDevMode(false))
})

test('a usage-limit wait says when it resumes, offers Resume now, and queues instead of steering', async ({ page, env }, info) => {
  const { panel } = await boot(page, env, { over: { phase: 'needs_you', state: 'waiting', step: 'Resumes at 17:25' } })
  await open(page, panel)
  const t = page.getByTestId('code-session')
  await expect(t.locator('.ct-head')).toContainText('Waiting until 17:25')
  await expect(t.locator('.ct-head')).not.toContainText('Needs you')
  await expect(page.getByTestId('ct-limit')).toContainText('17:25')
  await expect(t.getByRole('button', { name: 'Steer' })).toHaveCount(0)
  await expect(t.locator('textarea')).toHaveAttribute('placeholder', /limit lifts/)
  await shot(page, 'limit-wait', info)
  await page.getByTestId('ct-limit').getByRole('button', { name: 'Resume now' }).click()
  await expect.poll(() => calls(page)).toContain('POST resume-now')
})

test('Rewind is offered on an idle live session and is visible at rest', async ({ page, env }, info) => {
  const events = [...turn(1, 0), ...turn(2, 3), ...turn(3, 6)]
  const { panel } = await boot(page, env, { over: { phase: 'running', state: 'idle' }, events })
  await open(page, panel)
  const rw = page.getByTestId('rewind-to-here')
  await expect(rw).toHaveCount(2)
  await rw.first().hover()
  await expect(rw.first()).toHaveCSS('opacity', '1')
  await shot(page, 'rewind-idle', info)
})

test('the Sessions list says Running / Idle / Needs you / Waiting until / Failed / Done from the same reading as the header', async ({ page, env }, info) => {
  const { panel } = await boot(page, env, {
    over: RUNNING,
    others: [
      { phase: 'running', state: 'idle' },
      { phase: 'running', state: 'idle', error: 'error_during_execution' },
      { phase: 'needs_you', state: 'waiting', step: 'Resumes at 17:25' },
      { phase: 'needs_you', state: 'waiting', waiting: { kind: 'approval', approvalId: 'a', title: 'Run it?' } },
      { phase: 'done', state: 'idle', live: false },
    ],
  })
  const row = (id: string) => panel.locator(`[data-session="${id}"]`)
  await expect(row('s1')).toHaveAttribute('data-state', 'running')
  await expect(row('o0')).toContainText('Idle')
  await expect(row('o1')).toContainText('Failed')
  await expect(row('o2')).toContainText('Waiting until 17:25')
  await expect(row('o3')).toContainText('Needs you')
  await expect(row('o4')).toContainText('Done')
  await shot(page, 'sessions-list', info)
})

test('⌘⇧J says why nothing opened while Dev mode is off', async ({ page, env }) => {
  const { panel } = await boot(page, env, { over: { phase: 'running', state: 'idle' }, dev: false })
  await open(page, panel)
  await page.getByTestId('code-session').locator('textarea').blur()
  await page.getByTestId('code-session').locator('.ct-head').click()
  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.getByText(/terminal is part of Dev mode/i).first()).toBeVisible() // a toast shows the line as title and as description (#1184)
})
