import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Round 6 coding fixes, with STUBBED sessions and routes so every state is deterministic: Review beside the transcript, the Diff header and its Commit button, a visible Rewind action,
// the engine shown once, a steer that settles the interrupted ask, and a Bot switch that brings the session tab back. Dark and light shots go to the scratchpad.
const DIFF = [
  { path: 'src/greeting.ts', status: 'A', patch: '@@ -0,0 +1,2 @@\n+export const greet = (n: string) => `Hi ${n}`\n+export const shout = (n: string) => greet(n).toUpperCase()\n' },
  { path: 'src/greeting.test.ts', status: 'A', patch: "@@ -0,0 +1,2 @@\n+import { greet } from './greeting'\n+console.assert(greet('a') === 'Hi a')\n" },
]

async function stub(page: import('@playwright/test').Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId, DIFF }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'greeting-helper', costUsd: 0.31, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: ['src/greeting.ts', 'src/greeting.test.ts'], result: { at: now, base: 'origin/main', branch: 'greeting-helper', commitsAhead: 0, filesChanged: 2, insertions: 4, deletions: 0, dirty: true } }
    const sessions: Record<string, unknown> = {
      s1: { ...base, id: 's1', title: 'Add a greeting helper', engine: 'claude-code', state: 'running', live: true, phase: 'running', step: 'Thinking', tasks: [{ id: 't2', kind: 'local_bash', description: `${'cd packages/server/src && sed -i s/a/b/ file.ts && ' + 'x'.repeat(200)}b`, status: 'running', startedAt: now, at: now }] },
      s2: { ...base, id: 's2', title: 'Codex patch', engine: 'codex', model: 'codex', state: 'idle', live: false, phase: 'ready' },
      s3: { ...base, id: 's3', title: 'Steered run', engine: 'claude-code', state: 'running', live: true, phase: 'running', step: 'Thinking' },
    }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const LONG = 'cd packages/server/src && sed -i s/a/b/ file.ts && ' + 'x'.repeat(200)
    const steerText = 'please also check the other callers, they should share the same helper ' + 'word '.repeat(150) + 'END-OF-MESSAGE'
    const events: Record<string, unknown[]> = {
      s1: [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: go', from: 'owner', first: true }), ev(3, { kind: 'note', text: `Task started: ${LONG}` }), ev(4, { kind: 'note', text: `Task completed: ${LONG} (Fixed bare PATH)` }), ev(5, { kind: 'note', text: `Task started: ${LONG}b` }), ev(6, { kind: 'note', text: `Owner: ${steerText}`, from: 'owner' }), ev(7, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1000, subtype: 'success', steered: true })],
    }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'r6-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json(Object.values(sessions))
      const m = /^\/api\/claude-code\/sessions\/(s\d)(\/.*)?$/.exec(p)
      if (m) {
        const id = m[1]!, rest = m[2] ?? ''
        if (rest === '') return json(sessions[id])
        if (rest === '/events') return json(events[id] ?? [])
        if (rest === '/rewind-points') return json({ points: id === 's1' ? [{ turn: 1, seq: 3, conversation: true }] : [] })
        if (rest === '/diff') return json({ base: 'origin/main', files: DIFF })
        if (rest === '/git') return json({ branch: 'greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github' })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'greeting-helper', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId, DIFF })
}

async function openSession(page: import('@playwright/test').Page, env: { throwaway: string }, id: string) {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  return tab
}

test.beforeEach(async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
})

test('a task leaves no transcript line while it runs or once it finished (the row above the message box has it); the steer bubble is whole and has no "Cut short"', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await openSession(page, env, 's1')
  await expect(tab.getByTestId('bgwork-row')).toContainText('Waiting on 1 command')
  await expect(tab.getByTestId('bgwork-now')).toContainText('cd packages/server/src')
  await expect(tab.locator('.ct-line.task')).toHaveCount(0)
  await expect(tab.getByText(/^Running: /)).toHaveCount(0)
  await expect(tab.getByText('Task started')).toHaveCount(0)
  await expect(tab.getByText('Task completed')).toHaveCount(0)
  await expect(tab.locator('.ct-bubble').last()).toContainText('END-OF-MESSAGE')
  await expect(tab.getByText('Cut short')).toHaveCount(0)
})
