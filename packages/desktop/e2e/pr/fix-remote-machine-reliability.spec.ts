import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Remote machine reliability: a session whose computer is offline WAITS (a compact status line in the tab), and status chatter is never a transcript row.
// Sessions are STUBBED in the page (fetch), like coding friction pass 2, so every state is deterministic; the server side (no restart budget used, one notification, resume after hello) is covered by plugins/claude-code/offlinewait.test.ts.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Over = Record<string, unknown>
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

const OLD = [
  { kind: 'note', text: 'Process ended: restarting (3/3). Failed to spawn Claude Code process: sliger-ubuntu is offline or not responding' },
  { kind: 'note', text: 'Crashed 3 times in 5 minutes; not restarting again' },
  { kind: 'note', text: 'Failed: Failed to spawn Claude Code process: sliger-ubuntu is offline or not responding' },
  { kind: 'note', from: 'system', text: 'Relay: Tabs restarted while you were working. cd into /home/nate/Thesis and continue where you left off.' },
]
const GENUINE = [{ kind: 'note', from: 'owner', text: 'Owner: please continue the thesis', first: true }, { kind: 'text', text: 'Picking the thesis back up.' }]

test('a session whose computer is offline shows one compact status line, and no transcript row says restarting, crashed, failed or relay', async ({ page, env }) => {
  const notice = { kind: 'offline', text: 'Waiting for sliger-ubuntu to come online', machine: 'sliger-ubuntu', at: Date.now() }
  const { panel } = await boot(page, env, { over: { phase: 'running', state: 'waiting', live: true, step: 'Waiting for sliger-ubuntu to come back', notice, machineId: 'box', machineLabel: 'sliger-ubuntu' }, events: [...GENUINE, ...OLD] })
  await open(page, panel)
  const t = page.getByTestId('code-session')
  const line = t.getByTestId('ct-notice')
  await expect(line).toContainText('Waiting for sliger-ubuntu to come online')
  await expect(line).toHaveAttribute('data-kind', 'offline')
  await expect(t).toHaveAttribute('data-status', 'waiting') // not "needs you": nothing is asked of the owner
  await expect(t.getByTestId('ct-needs')).toHaveCount(0)
  await expect(t.getByText('Picking the thesis back up.')).toBeVisible() // genuine conversation stays
  for (const old of ['restarting (3/3)', 'Crashed 3 times', 'Failed to spawn', 'Tabs restarted while you were working']) await expect(t.getByText(old)).toHaveCount(0)
  await expect(page.getByTestId('ct-error')).toHaveCount(0)
})

test('a crashed session offers Resume in its error bar, and still has no status row in the transcript', async ({ page, env }) => {
  const notice = { kind: 'crashed', text: 'Crashed 3 times in 5 minutes; not restarting again', at: Date.now() }
  const { panel } = await boot(page, env, { over: { phase: 'failed', state: 'failed', live: false, error: 'The Claude Code process ended unexpectedly', notice }, events: [...GENUINE, ...OLD] })
  await open(page, panel)
  const t = page.getByTestId('code-session')
  await expect(t.getByRole('button', { name: 'Resume' })).toBeVisible()
  await expect(t.getByTestId('ct-notice')).toContainText('Crashed 3 times in 5 minutes')
  await expect(t.locator('.ct-note, [data-row="note"]').filter({ hasText: 'Crashed 3 times' })).toHaveCount(0)
  await expect(t.getByText('Process ended: restarting')).toHaveCount(0)
})
