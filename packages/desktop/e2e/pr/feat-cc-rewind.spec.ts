import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Rewind to turn N: a hover Rewind icon at the end of a settled turn, a confirm that lists the files, then the later turns stay in the transcript dimmed with a "Rewound" label.
// Stubbed session and rewind routes (the server side is covered by rewind.test.ts).
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

type Ev = Record<string, unknown>
const turn = (n: string): Ev[] => [
  { kind: 'note', text: `Owner: ${n} request`, from: 'owner', first: n === 'first' },
  { kind: 'status', state: 'running' },
  { kind: 'text', text: `${n} answer` },
  { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 4000, subtype: 'success' },
  { kind: 'status', state: 'idle' },
]
const events: Ev[] = [...turn('first'), ...turn('second'), ...turn('third')]
// seq of each turn's closing status event: 5, 10, 15
const points = [{ turn: 1, seq: 5, conversation: true }, { turn: 2, seq: 10, conversation: true }]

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
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: o.chat ? [{ seq: 1, updatedSeq: 1, entryId: 'ap-1', agentId, sessionId, createdAt: now, body: o.chat }] : [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions/s1/rewind-points') return json({ points: o.points })
      if (p === '/api/claude-code/sessions/s1/rewind-plan') return json({ restore: ['src/greeting.ts'], remove: ['src/extra.ts'], skipped: [], conflicts: [], notes: [], conversationNote: u.searchParams.get('turn') === '1' ? null : 'codex has no conversation rollback in Tabs yet' })
      if (p === '/api/claude-code/sessions/s1/rewind' && init?.method === 'POST') { const turn = JSON.parse(init.body).turn; ;(window as any).__rewound = turn; ev.push({ seq: ev.length + 1, at: Date.now(), kind: 'rewind', to: turn, after: o.points.find((x: any) => x.turn === turn).seq }); return json({ restore: ['src/greeting.ts'], remove: ['src/extra.ts'], skipped: [], notes: [], conversation: true, conversationNote: null }) }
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

test('Rewind to here: confirm lists the files, then the later turns are dimmed and labelled Rewound', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env, { events, points })
  const scroll = tab.locator('.ct-scroll')
  await expect(scroll).toContainText('third answer', { timeout: 15_000 })
  await expect(scroll.getByTestId('rewound-run')).toHaveCount(0)
  await expect(scroll.getByTestId('rewind-to-here')).toHaveCount(2) // the latest turn has nothing after it
  await scroll.getByTestId('rewind-to-here').first().click({ force: true })
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('Rewind to the end of turn 1?')
  await expect(dlg.getByTestId('rewind-plan')).toContainText('src/greeting.ts')
  await expect(dlg.getByTestId('rewind-plan')).toContainText('src/extra.ts')
  await expect(dlg).toContainText('conversation after turn 1 is dropped')
  await dlg.getByTestId('rewind-confirm').click()
  await expect(dlg).toHaveCount(0)
  const run = scroll.getByTestId('rewound-run')
  await expect(run).toHaveCount(1, { timeout: 15_000 })
  await expect(run).toContainText('Rewound')
  await expect(run).toContainText('second answer')
  await expect(run).toContainText('third answer')
  await expect(run).not.toContainText('first answer')
  expect(await run.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(1)
})
