import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding tab reads its transcript from the live event stream. The GET /events stub only ever returns the first page,
// so a line pushed on the stream can reach the transcript only through the stream, never through the 4 s poll.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

test('a pushed event shows in the transcript in under a second, and the stream resumes from the cursor after a drop', async ({ page, env }) => {
  test.setTimeout(90_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string }[]
  const agentId = agents.find((a) => a.id === env.throwaway)!.id
  await page.addInitScript((agentId: string) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const first = [{ seq: 1, at: now - 2000, kind: 'note', text: 'Owner: hello', from: 'owner', first: true }, { seq: 2, at: now - 1000, kind: 'text', text: 'Starting.' }]
    const w = window as unknown as { __push: (e: object) => void; __drop: () => void; __opens: number[]; __gets: number }
    w.__opens = []; w.__gets = 0
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const enc = new TextEncoder()
    w.__push = (e) => ctl?.enqueue(enc.encode(`event: ev\ndata: ${JSON.stringify(e)}\n\n`))
    w.__drop = () => { try { ctl?.close() } catch { /* already closed */ } }
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Live events', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/live', state: 'running', live: true, step: 'Working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000 }
    const data = { sessionId: 's1', title: 'Live events', repo: 'repo', branch: 'cc/live', state: 'running', live: true, phase: 'running', step: 'Working', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 60_000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'c1', agentId, sessionId: 'x', createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Live events"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events/stream') {
        w.__opens.push(Number(u.searchParams.get('after')))
        return new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c } }), { headers: { 'content-type': 'text/event-stream' } })
      }
      if (p === '/api/claude-code/sessions/s1/events') { w.__gets++; return json(first.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0))) }
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/live', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, agentId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toContainText('Starting.', { timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as any).__opens.length)).toBeGreaterThan(0)
  const gets = await page.evaluate(() => (window as any).__gets)

  const t0 = Date.now()
  await page.evaluate(() => (window as any).__push({ seq: 3, at: Date.now(), kind: 'text', text: 'Pushed over the stream.' }))
  await expect(tab).toContainText('Pushed over the stream.', { timeout: 1000 })
  expect(Date.now() - t0).toBeLessThan(1000)
  expect(await page.evaluate(() => (window as any).__gets)).toBe(gets) // no GET was needed

  // A dropped stream reconnects (backoff 1 s) from the cursor, and a replayed duplicate does not show twice.
  await page.evaluate(() => (window as any).__drop())
  await expect.poll(() => page.evaluate(() => (window as any).__opens), { timeout: 10_000 }).toContain(3)
  await page.evaluate(() => { const w = window as any; w.__push({ seq: 3, at: Date.now(), kind: 'text', text: 'Pushed over the stream.' }); w.__push({ seq: 4, at: Date.now(), kind: 'text', text: 'After the reconnect.' }) })
  await expect(tab).toContainText('After the reconnect.', { timeout: 1000 })
  await expect(tab.getByText('Pushed over the stream.')).toHaveCount(1)
})
