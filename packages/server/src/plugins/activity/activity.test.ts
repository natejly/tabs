import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'

test('activity plugin: tool call -> label, summary via cheap model idle clears; setting turns it off', async () => {
  const claude = new FakeClaude([], () => ({ line: '"Searching your inbox for the Acme invoice."' }))
  const { ctx, cleanup } = makeCtx(claude)
  const got: (string | null)[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'activity') got.push((p as { line: string | null }).line) })
  ctx.plugins.start()
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.setStatus(main.id, 'working')
    ctx.hub.activityViewers = 1 // a simple-chat client is subscribed
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'gmail_search', input: { q: 'Acme', token: 'secret-value' }, status: 'running', startedAt: 1 })
    assert.equal(got[0], 'Searching inbox')
    await waitFor(() => got.includes('Searching your inbox for the Acme invoice'))
    assert.equal(claude.reviews[0]!.model, 'claude-cli:claude-sonnet-5-6')
    assert.ok(!claude.reviews[0]!.user.includes('secret-value'))
    ctx.agents.setStatus(main.id, 'idle')
    assert.equal(got.at(-1), null)

    ctx.settings.put({ activity: { enabled: false } }, 'owner')
    const n = got.length
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u2', name: 'web_fetch', input: {}, status: 'running', startedAt: 2 })
    assert.equal(got.length, n)
  } finally {
    ctx.plugins.stop()
    cleanup()
  }
})

test('activity plugin: the static phrase shows at once and the summary runs on the Background model of any provider', async () => {
  const claude = new FakeClaude([], () => ({ line: 'Looking at the system files' }))
  const { ctx, cleanup } = makeCtx(claude)
  const got: (string | null)[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'activity') got.push((p as { line: string | null }).line) })
  ctx.plugins.start()
  try {
    const main = ctx.agents.ensureMain()
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner')
    ctx.agents.setStatus(main.id, 'working')
    ctx.hub.activityViewers = 1
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'bash', input: { command: 'cat /etc/passwd' }, status: 'running', startedAt: 1 })
    assert.equal(got[0], 'Running a command')
    await waitFor(() => claude.reviews.some((r) => r.source === 'activity'))
    const acts = claude.reviews.filter((r) => r.source === 'activity')
    assert.ok(acts.length >= 1)
    assert.equal(acts[0]!.model, ctx.settings.lowModel(main)) // ChatGPT Bot: its low tier, not a per-feature model
    assert.ok(!got.join('\n').includes('/etc'))
    ctx.agents.setStatus(main.id, 'idle')
    assert.equal(got.at(-1), null)
  } finally {
    ctx.plugins.stop()
    cleanup()
  }
})

test('activity plugin: no subscribed simple-chat client (Dev mode) -> no summary calls; vault values are scrubbed from the prompt', async () => {
  const claude = new FakeClaude([], () => ({ line: 'Doing a thing' }))
  const { ctx, cleanup } = makeCtx(claude)
  ctx.vault = { scrubAll: (t: string) => t.replaceAll('hunter2', '[vault]') } as typeof ctx.vault
  ctx.plugins.start()
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.setStatus(main.id, 'working')
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'web_fetch', input: { url: 'https://x.test/?q=hunter2' }, status: 'running', startedAt: 1 })
    await new Promise((r) => setTimeout(r, 60))
    const mine = () => claude.reviews.filter((r) => r.source !== 'botid') // role labels share the fake
    assert.equal(mine().length, 0)
    ctx.hub.activityViewers = 1
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u2', name: 'web_fetch', input: { url: 'https://x.test/?q=hunter2' }, status: 'running', startedAt: 2 })
    await waitFor(() => mine().length === 1)
    assert.ok(!mine()[0]!.user.includes('hunter2'))
  } finally {
    ctx.plugins.stop()
    cleanup()
  }
})

test('/events?activity=1 counts as a viewer and is the only stream that gets activity frames', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const open = async (q: string) => {
    const res = await app.request(`/events?x=1${q}`, { headers: { authorization: 'Bearer tok' } })
    const reader = res.body!.getReader()
    return { reader, close: () => reader.cancel() }
  }
  const text = async (r: ReadableStreamDefaultReader<Uint8Array>) => new TextDecoder().decode((await r.read()).value)
  try {
    const plain = await open('')
    assert.equal(ctx.hub.activityViewers, 0)
    const dev = await open('&activity=1')
    assert.equal(ctx.hub.activityViewers, 1)
    ctx.hub.publish('activity', { agentId: 'a', line: 'Searching…' })
    assert.match(await text(dev.reader), /event: activity/)
    ctx.hub.publish('agent', { id: 'zz' } as never)
    assert.doesNotMatch(await text(plain.reader), /activity/) // the plain stream's first frame is the agent one
    await dev.close()
    await waitFor(() => ctx.hub.activityViewers === 0)
    await plain.close()
  } finally {
    cleanup()
  }
})

test('Stop all aborts the in-flight activity summary: no line, no unhandled rejection, no new call while halted', async () => {
  let seen: AbortSignal | undefined
  const claude = new FakeClaude([], (r) => new Promise((_, no) => { seen = r.signal; r.signal?.addEventListener('abort', () => no(new Error('aborted'))) }))
  const { ctx, root, cleanup } = makeCtx(claude)
  const got: (string | null)[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'activity') got.push((p as { line: string | null }).line) })
  const unhandled: unknown[] = []
  const onUnhandled = (e: unknown) => unhandled.push(e)
  process.on('unhandledRejection', onUnhandled)
  ctx.plugins.start()
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    const main = ctx.agents.ensureMain()
    ctx.agents.setStatus(main.id, 'working')
    ctx.hub.activityViewers = 1
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'gmail_search', input: { q: 'Acme' }, status: 'running', startedAt: 1 })
    await waitFor(() => !!seen)
    assert.equal(seen!.aborted, false)
    const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    assert.equal(res.status, 200)
    assert.equal(seen!.aborted, true)
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(got, ['Searching inbox']) // the static label only; the summary never published
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
    ctx.plugins.stop()
    cleanup()
  }
})

test('activity: while halted a new summary makes no review call', async () => {
  const claude = new FakeClaude([], () => ({ line: 'x' }))
  const { ctx, cleanup } = makeCtx(claude)
  ctx.plugins.start()
  try {
    const main = ctx.agents.ensureMain()
    ctx.settings.setHalted(true)
    ctx.agents.setStatus(main.id, 'working')
    ctx.hub.activityViewers = 1
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'gmail_search', input: {}, status: 'running', startedAt: 1 })
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(claude.reviews.length, 0)
  } finally { ctx.plugins.stop(); cleanup() }
})
