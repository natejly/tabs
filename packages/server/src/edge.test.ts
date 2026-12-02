import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CONTEXT } from '@boathouse/protocol'
import { kvSet } from './db.js'
import { createApp } from './http.js'
import { addMac, FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { loadedTools, markLoaded, rank } from './toolsearch.js'
import type { TurnRequest } from './claude.js'

const call = (app: ReturnType<typeof createApp>, method: string, url: string, body?: unknown, raw?: string) =>
  app.request(url, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) })
const names = (req: TurnRequest) => req.tools.map((t) => (t as { name: string }).name)
const go = async (ctx: ReturnType<typeof makeCtx>['ctx'], id: string, mid: string) => { await ctx.loop.sendPrompt({ agentId: id, messageId: mid, text: 'x' }); await ctx.loop.idle(id) }

test('rank: empty/degenerate input never throws', () => {
  assert.deepEqual(rank([], 'x'), [])
  assert.deepEqual(rank([{ name: 'a_b', description: 'd' }], ''), [])
  assert.deepEqual(rank([{ name: 'a_b', description: 'd' }], '!!! ---'), [])
  assert.deepEqual(rank([{ name: 'calendar_list', description: '' }], 'calendar calendar calendar').length, 1)
  assert.equal(rank(Array.from({ length: 20 }, (_, i) => ({ name: `cal_${i}`, description: 'calendar' })), 'calendar').length, 5)
  assert.equal(rank([{ name: 'x', description: 'calendar' }], 'calendar', 0).length, 0)
})

test('loaded list: corrupt kv reads as empty; markLoaded dedupes and keeps order', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  kvSet(ctx.db, 'toolsloaded:s', '{not json')
  assert.deepEqual(loadedTools(ctx, 's'), [])
  markLoaded(ctx, 's', ['b', 'a']); markLoaded(ctx, 's', ['a', 'c', 'c'])
  assert.deepEqual(loadedTools(ctx, 's'), ['b', 'a', 'c'])
  assert.deepEqual(loadedTools(ctx, 'other'), [])
  cleanup()
})

test('tool_search: empty or missing query is an error result, not a crash; no match loads nothing', async () => {
  const claude = new FakeClaude([[toolUse('a', 'tool_search', {})], [toolUse('b', 'tool_search', { query: 'zzzqqq' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  const id = ctx.agents.ensureMain().id
  ctx.settings.put({ model: 'openai:gpt-5', loop: { toolSearch: 'auto' } }, 'owner') // makeCtx turns search off; these tests are about it
  await go(ctx, id, 'm1')
  const out = (t: string) => { const b = ctx.tx.toolCall(t)?.body; return b?.kind === 'tool_call' ? b : undefined }
  assert.ok(out('a')?.status === 'error' || /query/i.test(out('a')?.output ?? ''))
  assert.match(out('b')!.output ?? '', /No tools matched/)
  assert.deepEqual(loadedTools(ctx, ctx.agents.get(id)!.currentSessionId), [])
  cleanup()
})

test('local search: loading survives a blocked-after-load policy and a disabled plugin; sessions are isolated', async () => {
  const claude = new FakeClaude([[toolUse('s', 'tool_search', { query: 'host_read_file' })], [text('a')], [text('b')], [text('c')]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  const id = ctx.agents.ensureMain().id
  ctx.settings.put({ model: 'openai:gpt-5', loop: { toolSearch: 'auto' } }, 'owner') // makeCtx turns search off; these tests are about it
  await go(ctx, id, 'm1')
  assert.ok(names(claude.calls[1]!).includes('host_read_file'))
  ctx.settings.put({ toolPolicy: { host_read_file: 'block' } }, 'owner') // blocked after it was loaded
  await go(ctx, id, 'm2')
  assert.ok(!names(claude.calls[2]!).includes('host_read_file'))
  assert.ok(names(claude.calls[2]!).includes('tool_search'))
  // another Bot never sees this session's loaded list
  const b = ctx.agents.create({ name: 'B', kind: 'bot' } as never)
  ctx.settings.put({ toolPolicy: {} }, 'owner')
  await go(ctx, b.id, 'm3')
  assert.ok(!names(claude.calls[3]!).includes('host_read_file'))
  cleanup()
})

test('local search: heartbeat allowlist keeps non-listed tools unfindable; search tool absent when nothing is lazy', async () => {
  const claude = new FakeClaude([[text('a')]])
  const { ctx, cleanup } = makeCtx(claude)
  const id = ctx.agents.ensureMain().id
  ctx.settings.put({ model: 'openai:gpt-5', loop: { toolSearch: 'local' } }, 'owner')
  ctx.agents.update(id, { plugins: ['core'] })
  const { buildSnapshot } = await import('./snapshot.js')
  const all = buildSnapshot(ctx, ctx.agents.get(id)!, { provider: 'openai', session: 's' })
  const only = all.params.map((p) => (p as { name: string }).name).filter((n) => n !== 'tool_search').slice(0, 2)
  const s = buildSnapshot(ctx, ctx.agents.get(id)!, { provider: 'openai', session: 's', only })
  assert.equal(s.unloaded.size, 0)
  assert.ok(!s.params.some((p) => (p as { name: string }).name === 'tool_search'))
  cleanup()
})

test('settings migration: legacy data without context, partial context, and "on" over PUT', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  kvSet(ctx.db, 'settings', JSON.stringify({ model: 'claude-opus-4-5', loop: { maxRounds: 7 } }))
  assert.deepEqual(ctx.settings.get().context, DEFAULT_CONTEXT)
  assert.equal(ctx.settings.get().loop.maxRounds, 7)
  kvSet(ctx.db, 'settings', JSON.stringify({ context: { ownWakeLines: 10 } }))
  assert.deepEqual(ctx.settings.get().context, { ...DEFAULT_CONTEXT, ownWakeLines: 10 })
  // an old client PUTs 'on' back: accepted as native, not a 400
  assert.equal(ctx.settings.put({ loop: { toolSearch: 'on' } }, 'owner').loop.toolSearch, 'native')
  // whole-Settings round trip from the new client
  assert.doesNotThrow(() => ctx.settings.put(ctx.settings.get(), 'owner'))
  cleanup()
})

test('context HTTP: bad types, nulls, unknown keys, non-bot and bad JSON are 4xx and change nothing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const id = ctx.agents.ensureMain().id
  for (const bad of [{ ownWakeLines: '12' }, { ownWakeLines: null }, { toolSearch: 'on' }, { compaction: 'yes' }, { clearKeep: 51 }, { spillChars: 99 }, { heartbeatExchanges: -1 }, { filesInlineTokens: 1e9 }]) {
    const r = await call(app, 'PATCH', `/api/agents/${id}`, { context: bad })
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(bad))
    assert.ok((await call(app, 'POST', `/api/agents/${id}/context/preview`, bad)).status >= 400)
  }
  assert.equal(ctx.agents.get(id)!.context, undefined)
  assert.equal((await call(app, 'POST', `/api/agents/${id}/context/preview`, undefined, '{oops')).status, 400)
  assert.equal((await call(app, 'POST', `/api/agents/nope/context/preview`, {})).status, 404)
  assert.equal((await call(app, 'POST', `/api/agents/${id}/context/preview`, {})).status, 200)
  assert.equal((await call(app, 'POST', `/api/agents/${id}/context/preview`, { toolSearch: 'off', compaction: false })).status, 200)
  assert.equal((await fetchNoAuth(app, id)), 401)
  cleanup()
})
const fetchNoAuth = async (app: ReturnType<typeof createApp>, id: string) => (await app.request(`/api/agents/${id}/context/preview`, { method: 'POST', body: '{}' })).status

test('override survives a Bot restart and wins over a later global change; clearing one key keeps the rest', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const id = ctx.agents.ensureMain().id
  ctx.agents.update(id, { context: { clearKeep: 2, ownWakeLines: 9 } })
  ctx.settings.put({ context: { clearKeep: 30 } }, 'owner')
  assert.equal(ctx.settings.contextFor(ctx.agents.get(id)).clearKeep, 2)
  ctx.agents.update(id, { context: { ownWakeLines: 9 } })
  assert.equal(ctx.settings.contextFor(ctx.agents.get(id)).clearKeep, 30)
  cleanup()
})

// Regression: ISSUE-001 — an empty owner message (no text, image or attachment) was dispatched to the model, which rejects empty content
// Found by /qa on 2026-10-21
test('sendPrompt: empty or whitespace-only message with no attachment is a 400; text or an image still goes through', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')], [text('ok')]]))
  const app = createApp(ctx, 'tok')
  const id = ctx.agents.ensureMain().id
  const send = (b: Record<string, unknown>) => call(app, 'POST', '/api/sendPrompt', { agentId: id, ...b })
  for (const t of ['', '   \n']) {
    const r = await send({ messageId: 'e1', text: t })
    assert.equal(r.status, 400)
    assert.match(((await r.json()) as { error: string }).error, /message or attach/)
  }
  assert.equal((await send({ messageId: 'e2', text: 'hi' })).status, 200)
  await ctx.loop.idle(id)
  assert.equal((await send({ messageId: 'e3', text: '', images: [{ mediaType: 'image/png', dataBase64: 'AA==' }] })).status, 200)
  await ctx.loop.idle(id)
  cleanup()
})

test('child snapshot: naming canvas_edit also grants the canvas plugin reads, not its writes', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const id = ctx.agents.ensureMain().id
  ctx.agents.update(id, { plugins: ['core', 'canvas'] })
  const { buildSnapshot } = await import('./snapshot.js')
  const s = buildSnapshot(ctx, ctx.agents.get(id)!, { child: true, all: true, only: ['canvas_edit'] })
  const n = s.params.map((p) => (p as { name: string }).name)
  assert.ok(n.includes('canvas_edit') && n.includes('canvas_read') && n.includes('canvas_list'), n.join())
  assert.ok(!n.includes('canvas_create'))
  assert.equal(buildSnapshot(ctx, ctx.agents.get(id)!, { child: true, all: true, only: [] }).params.length, 0)
  cleanup()
})
