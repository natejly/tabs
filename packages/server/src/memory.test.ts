import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MemoryLine, MemoryScope } from '@boathouse/protocol'
import type { Block, TurnRequest } from './claude.js'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import { kvGet } from './db.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { compressBacklog, ENTRY_BYTES, legacy, mem, OWNER } from './plugins/optmem/optmem.js'
import optmem from './plugins/optmem/index.js'
import memoryPlugin from './plugins/memory/index.js'
import type { PluginManifest } from './plugins/types.js'
import type { MemoryStore } from './slots.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { targetOf } from './toolpipeline.js'
import { ragPlugin } from './ragtest.js'

type Script = Array<Block[] | ((req: TurnRequest) => Block[])>
async function withCtx(script: Script, fn: (x: { ctx: Ctx; claude: FakeClaude; a: string }) => Promise<void>): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    await fn({ ctx, claude, a: ctx.agents.ensureMain().id })
  } finally {
    cleanup()
  }
}
const run = async (ctx: Ctx, agentId: string, id: string, msg: string) => {
  await ctx.loop.sendPrompt({ agentId, messageId: id, text: msg })
  await ctx.loop.idle(agentId)
}
const out = (ctx: Ctx, id: string, tu: string) => {
  const b = ctx.tx.toolCall(tu)?.body
  return b?.kind === 'tool_call' ? b : undefined
}
const fill = (ctx: Ctx, a: string, n: number) => {
  for (let i = 0; i < n; i++) mem(ctx).append(a, `fact ${i}`)
}
const nap = async (ctx: Ctx, a: string) => {
  while (mem(ctx).pending(a).length) {
    const [lo, hi] = mem(ctx).pending(a)[0]!
    await callAs(ctx, a, 'memory_nap', { range: `${lo}-${hi - 1}`, text: `sum ${lo}-${hi - 1}` })
  }
}
const callAs = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, o: { tainted?: boolean; source?: 'user' | 'routine' | 'heartbeat' | 'task'; sources?: string[]; isChild?: boolean } = {}): Promise<string> => {
  const def = [...ctx.plugins.get('memory')!.tools, ...ctx.plugins.get('optmem')!.tools].find((t) => t.name === name)!
  const turn = { quiet: false, tainted: !!o.tainted, sources: new Set(o.sources ?? []), source: o.source ?? 'user' }
  return def.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source: turn.source, isChild: !!o.isChild } as never)
}
const sysText = async (ctx: Ctx, a: string, child = false) => {
  const ag = ctx.agents.get(a)!
  return (await buildSystem(ctx, ag, buildSnapshot(ctx, ag, child ? { child: true } : {}))).map((b) => b.text).join('\n---\n')
}
const authed = (ctx: Ctx) => ({ app: createApp(ctx, 'tok'.repeat(20)), h: { Authorization: `Bearer ${'tok'.repeat(20)}` } })

test('P6 purge: tainted notes carry the source; purge tombstones them and invalidates covering nodes', async () => {
  const web: Block[] = [
    { type: 'server_tool_use', id: 'w1', name: 'web_fetch', input: { url: 'https://example.com' } },
    { type: 'web_fetch_tool_result', tool_use_id: 'w1', content: { type: 'web_fetch_result', url: 'https://example.com', content: {} } },
  ] as unknown as Block[]
  await withCtx([[...web, toolUse('n1', 'memory_note', { text: 'from the web' })], [text('ok')]], async ({ ctx, a }) => {
    mem(ctx).append(a, 'trusted 0')
    await run(ctx, a, 'm1', 'go')
    mem(ctx).append(a, 'trusted 2')
    mem(ctx).append(a, 'trusted 3')
    assert.equal(mem(ctx).list(a)[1]!.source, 'web')
    await nap(ctx, a)
    assert.equal(mem(ctx).pending(a).length, 0)
    const r = await ctx.plugins.purgeSource('web')
    assert.equal(r.plugins.memory, 1)
    assert.deepEqual(mem(ctx).list(a).map((m) => m.text), ['trusted 0', 'trusted 2', 'trusted 3'])
    assert.equal(mem(ctx).len(a), 4) // ids stay stable
    assert.equal(mem(ctx).node(a, 0, 2), 'trusted 0') // one line left in 0-1: it stands for the block, no nap (audit M6)
    assert.deepEqual(mem(ctx).pending(a), [[0, 4]])
    assert.equal(mem(ctx).node(a, 2, 4), 'sum 2-3') // untouched
    assert.doesNotMatch(mem(ctx).wake(a), /from the web/)
    assert.equal(await callAs(ctx, a, 'memory_recall', { query: 'web' }), 'No match.')
    assert.doesNotMatch(mem(ctx).nextNap(a)!, /from the web/)
  })
})

test('HTTP: list the log, delete tombstones', async () => {
  await withCtx([], async ({ ctx, a }) => {
    fill(ctx, a, 2)
    await nap(ctx, a)
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
    const list = async () => (await (await app.request(`/api/memories?agentId=${a}`, { headers: h })).json()) as { id: string; text: string }[]
    const l = await list()
    assert.deepEqual(l.map((m) => m.text), ['fact 0', 'fact 1'])
    assert.equal((await app.request(`/api/memories/${l[0]!.id}`, { method: 'DELETE', headers: h })).status, 200)
    assert.deepEqual((await list()).map((m) => m.text), ['fact 1'])
    assert.equal(mem(ctx).node(a, 0, 2), 'fact 1') // the old summary is gone; the one line left stands for the block (audit M6)
    assert.equal((await app.request(`/api/memories/${l[0]!.id}`, { method: 'DELETE', headers: h })).status, 404)
  })
})

test('HTTP: edit replaces the line and drops the summary that covered it', async () => {
  await withCtx([], async ({ ctx, a }) => {
    fill(ctx, a, 2)
    await nap(ctx, a)
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}`, 'content-type': 'application/json' }
    const list = async () => (await (await app.request(`/api/memories?agentId=${a}`, { headers: h })).json()) as { id: string; text: string }[]
    const id = (await list())[0]!.id
    assert.equal((await app.request(`/api/memories/${id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ text: 'fact changed' }) })).status, 200)
    assert.deepEqual((await list()).map((m) => m.text), ['fact changed', 'fact 1'])
    assert.equal(mem(ctx).node(a, 0, 2), undefined)
    assert.equal((await app.request(`/api/memories/${id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ text: 'a\nb' }) })).status, 400)
    assert.equal((await list())[0]!.text, 'fact changed')
    assert.equal((await app.request('/api/memories/nope:9', { method: 'PATCH', headers: h, body: JSON.stringify({ text: 'x' }) })).status, 404)
  })
})

test('HTTP: owner POST appends one line, validates like memory_note', async () => {
  await withCtx([], async ({ ctx, a }) => {
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
    const post = (agentId: string, text: string) => app.request('/api/memories', { method: 'POST', headers: h, body: JSON.stringify({ agentId, text }) })
    assert.equal((await post(a, 'likes tea')).status, 201)
    assert.equal((await post(a, 'a\nb')).status, 400)
    assert.equal((await post(a, 'x'.repeat(ENTRY_BYTES + 1))).status, 400)
    assert.equal((await post('nope', 'hi')).status, 404)
    const l = (await (await app.request(`/api/memories?agentId=${a}`, { headers: h })).json()) as { text: string; source?: string }[]
    assert.deepEqual(l.map((m) => [m.text, m.source]), [['likes tea', 'owner']])
  })
})

test('turns: wake is its own system block after the persona; sub-agents get no memory tools or wake', async () => {
  const script: Script = [
    [toolUse('k1', 'task', { description: 'dig', prompt: 'look', background: false })],
    [text('child done')],
    [text('ok')],
  ]
  await withCtx(script, async ({ ctx, claude, a }) => {
    mem(ctx).append(a, 'Owner is a vegetarian')
    await run(ctx, a, 'm1', 'go')
    const parent = claude.calls[0]!
    parent.system = parent.system.filter((b) => !/^(Not connected|Enabled but not connected|You are running on |Files of this Bot|Web: |You are the owner's personal assistant, and this chat is a text thread)/.test((b as { text: string }).text)) // connection list, serving-model line and Web note have their own blocks
    const pn = parent.tools.map((t) => (t as { name: string }).name)
    assert.ok(pn.includes('memory_note') && pn.includes('memory_recall'))
    assert.equal(parent.system.length, 3)
    assert.match((parent.system[1] as { text: string }).text, /^Your name is/)
    assert.ok((parent.system[1] as { cache_control?: unknown }).cache_control)
    assert.match((parent.system[2] as { text: string }).text, /^Your memory, oldest first[\s\S]*vegetarian/)
    assert.equal((parent.system[2] as { cache_control?: unknown }).cache_control, undefined)
    const child = claude.calls.find((c) => !c.tools.some((t) => /^memory_/.test((t as { name: string }).name)))! // the task runs in the background, so its request order against the parent's follow-up is timing
    assert.ok(!child.tools.some((t) => /^memory_/.test((t as { name: string }).name)))
    assert.doesNotMatch(JSON.stringify(child.system), /vegetarian|Your memory, oldest first/)
    // memory is part of Core: a narrow stored list keeps the wake
    ctx.agents.update(a, { plugins: ['core'] })
    claude['script'].push([text('plain')])
    await run(ctx, a, 'm2', 'again')
    assert.equal(claude.calls.at(-1)!.system.filter((b) => !/^(Not connected|Enabled but not connected|You are running on |Files of this Bot|Web: |You are the owner's personal assistant, and this chat is a text thread)/.test((b as { text: string }).text)).length, 3)
    assert.equal(out(ctx, a, 'k1')?.status, 'done')
  })
})


test('shared note: accepted only in a clean owner turn, else refused and the provider is never called', async () => {
  await withCtx([], async ({ ctx, a }) => {
    assert.match(await callAs(ctx, a, 'memory_note', { text: 'Name is Ada', scope: 'owner' }), /^Saved to shared owner memory as #0/)
    assert.deepEqual(mem(ctx).list(OWNER).map((m) => [m.text, m.by, m.scope]), [['Name is Ada', a, 'owner']])
    const cases: [string, Parameters<typeof callAs>[4]][] = [
      ['tainted', { tainted: true }], ['sources', { sources: ['web'] }], ['routine', { source: 'routine' }],
      ['heartbeat', { source: 'heartbeat' }], ['task', { source: 'task' }], ['child', { isChild: true, source: 'task' }],
    ]
    const REFUSAL = 'Shared memory can only be written from a normal chat with the owner, before reading untrusted content. Note it as your own memory instead, or ask the owner to repeat it in a fresh chat.'
    for (const [n, o] of cases) assert.ok((await callAs(ctx, a, 'memory_note', { text: `from ${n}`, scope: 'owner' }, o)).startsWith(`${REFUSAL} (Why: `), n) // the reason follows (audit M2)
    assert.equal(mem(ctx).len(OWNER), 1)
    assert.deepEqual(mem(ctx).list(a), []) // no fallback to the Bot's own memory
    assert.match(await callAs(ctx, a, 'memory_note', { text: 'plain' }), /^Saved as #0/)
  })
})

test('every Bot sees the shared block, before its own; subagents and empty shared get none', async () => {
  await withCtx([], async ({ ctx, a }) => {
    const other = ctx.agents.create({ name: 'Other', instructions: 'o', plugins: ['core', 'memory'] }).id
    mem(ctx).append(other, 'other private fact')
    mem(ctx).append(a, 'a own fact')
    assert.doesNotMatch(await sysText(ctx, other), /shared by all Bots/)
    mem(ctx).append(OWNER, 'Lives in Lisbon', 'owner', 0, a)
    for (const id of [a, other]) {
      const t = await sysText(ctx, id)
      assert.ok(t.indexOf('shared by all Bots') > 0 && t.indexOf('Lives in Lisbon') < t.indexOf('Your memory, oldest first'), id)
    }
    assert.doesNotMatch(await sysText(ctx, other), /Lisbon[\s\S]*Lisbon/)
    assert.doesNotMatch(await sysText(ctx, a), /other private fact/)
    assert.doesNotMatch(await sysText(ctx, a, true), /shared by all Bots|Lisbon/)
    // cache stability: a new shared line leaves the persona block byte-identical
    const before = (await sysText(ctx, a)).split('\n---\n').slice(0, 2).join()
    mem(ctx).append(OWNER, 'Has a dog', 'owner', 0, a)
    assert.equal((await sysText(ctx, a)).split('\n---\n').slice(0, 2).join(), before)
  })
})

test('HTTP: shared list/post/delete tombstones and drops covering summaries', async () => {
  await withCtx([], async ({ ctx, a }) => {
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
    const post = (text: string) => app.request('/api/memories', { method: 'POST', headers: h, body: JSON.stringify({ agentId: a, text, shared: true }) })
    assert.equal((await post('Likes tea')).status, 201)
    assert.equal((await post('Has a cat')).status, 201)
    mem(ctx).putNode(OWNER, 0, 2, 'tea and cat')
    const list = async () => (await (await app.request('/api/memories?scope=owner', { headers: h })).json()) as { id: string; text: string; scope: string; by: string }[]
    const l = await list()
    assert.deepEqual(l.map((m) => [m.id, m.text, m.scope, m.by]), [['owner:0', 'Likes tea', 'owner', 'owner'], ['owner:1', 'Has a cat', 'owner', 'owner']])
    assert.deepEqual(mem(ctx).list(a), []) // not in the Bot's own list
    assert.equal((await app.request('/api/memories/owner:0', { method: 'DELETE', headers: h })).status, 200)
    assert.deepEqual((await list()).map((m) => m.text), ['Has a cat'])
    assert.equal(mem(ctx).node(OWNER, 0, 2), 'Has a cat') // the summary with tea is gone; the one line left stands for the block (audit M6)
    assert.doesNotMatch(mem(ctx).wake(OWNER, false), /Likes tea/)
  })
})


test('migrate: Bots get the memory plugin once on installs that predate it', async () => {
  await withCtx([], async ({ ctx, a }) => {
    ctx.agents.update(a, { plugins: ['core'] })
    memoryPlugin.migrate!(ctx)
    assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'memory'])
    ctx.agents.update(a, { plugins: ['core'] })
    memoryPlugin.migrate!(ctx)
    assert.deepEqual(ctx.agents.get(a)!.plugins, ['core']) // once
    assert.equal(kvGet(ctx.db, 'memory.plugin_given'), '1')
  })
})

// ---- the split: the consumer talks to whichever provider is chosen ----
function fakeStore(): MemoryStore & { lines: MemoryLine[] } {
  const lines: MemoryLine[] = []
  return {
    lines,
    async note(agentId, t, o = {}) {
      const scope = o.scope ?? 'bot'
      lines.push({ id: `fake:${lines.length}`, agentId: scope === 'owner' ? 'owner' : agentId, index: lines.length, text: t, createdAt: o.at ?? Date.now(), scope, ...(o.source ? { source: o.source } : {}) })
      return `fake saved ${lines.length - 1}`
    },
    async recall(_a, q, o = {}) { return `fake recall ${q} ${o.scope ?? 'both'}` },
    async wake(a) { return `FAKE WAKE for ${a}` },
    async list(o = {}) { return lines.filter((l) => (!o.scope || l.scope === o.scope) && (!o.agentId || l.agentId === o.agentId || l.scope === 'owner')) },
    async remove(id) { const i = lines.findIndex((l) => l.id === id); if (i >= 0) lines.splice(i, 1); return i >= 0 },
    async purgeSource() { return 0 },
    async onAgentDelete() {},
  }
}
const fakeMem = (store: MemoryStore): PluginManifest => ({
  id: 'fakemem', name: 'Fake memory', icon: 'x', version: '1.0.0', description: 'fake', tools: [], hot: [], outbound: [],
  hidden: true, suggestable: false, defaultEnabled: false,
  provides: [{ slot: 'memory', id: 'fake', label: 'Fake', impl: store }],
})

test('split: with a fake provider chosen, the extra tools vanish, wake and /api/memories come from the fake', async () => {
  const store = fakeStore()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [fakeMem(store)], { memory: 'fake' })
  try {
    const a = ctx.agents.ensureMain()
    const names = buildSnapshot(ctx, a).params.map((p) => (p as { name: string }).name)
    assert.ok(names.includes('memory_note') && names.includes('memory_recall'))
    assert.ok(!names.some((n) => /^memory_(nap|zoom|forget)$/.test(n)))
    assert.match(await sysText(ctx, a.id), /FAKE WAKE for/)
    assert.doesNotMatch(await sysText(ctx, a.id), /Your memory, oldest first|memory_nap/)
    assert.equal(await callAs(ctx, a.id, 'memory_note', { text: 'o', scope: 'owner' }), 'fake saved 0')
    await callAs(ctx, a.id, 'memory_note', { text: 'b' })
    assert.equal(await callAs(ctx, a.id, 'memory_recall', { query: 'x', scope: 'owner' }), 'fake recall x owner')
    assert.equal(mem(ctx).len(OWNER) + mem(ctx).len(a.id), 0) // OptMem untouched
    const { app, h } = authed(ctx)
    const get = async (q: string) => ((await (await app.request(`/api/memories${q}`, { headers: h })).json()) as MemoryLine[]).map((l) => l.text)
    assert.deepEqual(await get('?scope=owner'), ['o'])
    assert.deepEqual(await get(`?agentId=${a.id}&scope=bot`), ['b'])
  } finally {
    cleanup()
  }
})

test('split: export then import round-trips scope, text, createdAt and source on the fake', async () => {
  const src = fakeStore(), dst = fakeStore()
  const x = makeCtx(new FakeClaude([]), undefined, [fakeMem(src)], { memory: 'fake' })
  const y = makeCtx(new FakeClaude([]), undefined, [fakeMem(dst)], { memory: 'fake' })
  try {
    const a1 = y.ctx.agents.ensureMain().id // an import only takes lines for a Bot that exists here
    await src.note(a1, 'likes tea', { scope: 'owner', at: 1234, source: 'owner' })
    await src.note(a1, 'ran the build', { at: 5678 })
    const ex = await authed(x.ctx).app.request('/api/memories/export', { headers: authed(x.ctx).h })
    assert.match(ex.headers.get('content-type')!, /text\/plain/)
    const body = await ex.text()
    const { app, h } = authed(y.ctx)
    const r = await app.request('/api/memories/import', { method: 'POST', headers: h, body })
    assert.deepEqual(await r.json(), { imported: 2, skipped: 0 })
    const pick = (l: MemoryLine) => [l.scope, l.agentId, l.text, l.createdAt, l.source]
    assert.deepEqual(dst.lines.map(pick), src.lines.map(pick))
    assert.equal((await app.request('/api/memories/import', { method: 'POST', headers: h, body: 'not json' })).status, 400)
  } finally {
    x.cleanup()
    y.cleanup()
  }
})

test('split: OptMem export/import keeps scope and createdAt', async () => {
  await withCtx([], async ({ ctx, a }) => {
    mem(ctx).append(OWNER, 'Name: Ada', 'owner', 1000, 'owner')
    mem(ctx).append(a, 'own thing', undefined, 2000)
    const { app, h } = authed(ctx)
    const body = await (await app.request('/api/memories/export', { headers: h })).text()
    assert.deepEqual(body.split('\n').map((l) => JSON.parse(l)), [
      { scope: 'bot', agentId: a, text: 'own thing', createdAt: 2000 },
      { scope: 'owner', agentId: 'owner', text: 'Name: Ada', createdAt: 1000, source: 'owner' },
    ].sort((p, q) => (p.agentId < q.agentId ? -1 : 1)))
    const owner = await (await app.request('/api/memories/export?scope=owner', { headers: h })).text()
    assert.equal(owner.split('\n').length, 1)
  })
})

test('split: a Bot overridden to a missing provider gets the SlotError text and OptMem is untouched', async () => {
  await withCtx([[toolUse('n1', 'memory_note', { text: 'lost?' })], [text('ok')]], async ({ ctx, a }) => {
    ctx.agents.update(a, { capabilities: { memory: 'nope' } })
    await run(ctx, a, 'm1', 'go')
    const b = out(ctx, a, 'n1')!
    assert.match(String(b.output), /Memory provider "nope" is not available: not installed\./)
    assert.equal(mem(ctx).len(a) + mem(ctx).len(OWNER), 0)
    const r = await authed(ctx).app.request(`/api/memories?agentId=${a}`, { headers: authed(ctx).h })
    assert.equal(r.status, 503)
  })
})

test('split: the owner block of wake is the same text for two Bots; each own block differs', async () => {
  await withCtx([], async ({ ctx, a }) => {
    const b = ctx.agents.create({ name: 'Other', instructions: 'o', plugins: ['core', 'memory'] }).id
    mem(ctx).append(OWNER, 'Lives in Lisbon', 'owner', 0, a)
    mem(ctx).append(a, 'a fact', undefined, 0)
    mem(ctx).append(b, 'b fact', undefined, 0)
    const wake = async (id: string) => [await ctx.slots.get('memory').wake(id, () => true)].flat()
    const [oa, ma] = await wake(a), [ob, mb] = await wake(b)
    assert.equal(oa, ob)
    assert.match(oa!, /Lisbon/)
    assert.notEqual(ma, mb)
    assert.match(ma!, /a fact/)
    assert.match(mb!, /b fact/)
  })
})

test('split: the optmem plugin is hidden, off by default, and owns the OptMem tools', () => {
  assert.equal(optmem.hidden, true)
  assert.equal(optmem.defaultEnabled, false)
  assert.deepEqual(optmem.tools.map((t) => t.name), ['memory_nap', 'memory_zoom', 'memory_forget'])
  assert.deepEqual(memoryPlugin.tools.map((t) => t.name), ['memory_note', 'memory_recall'])
  assert.ok(ENTRY_BYTES && legacy)
})

test('async buildSystem: concurrent builds for one Bot (a slow provider, a preview in flight) are byte-identical', async () => {
  const store = fakeStore()
  let n = 0
  store.wake = async (a) => { await new Promise((r) => setTimeout(r, 5 * (++n % 4))); return `SLOW WAKE for ${a}` } // returns after different delays
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [fakeMem(store)], { memory: 'fake' })
  try {
    const a = ctx.agents.ensureMain()
    const { withoutSummaries } = await import('./plugins/core/ctxindex.js')
    const builds = await Promise.all([sysText(ctx, a.id), withoutSummaries(() => sysText(ctx, a.id)), sysText(ctx, a.id), sysText(ctx, a.id)])
    assert.ok(builds.every((b) => b === builds[0]))
    assert.match(builds[0]!, /SLOW WAKE/)
    // the same bytes as a quiet, sequential build
    assert.equal(await sysText(ctx, a.id), builds[0])
  } finally {
    cleanup()
  }
})

test('old transcripts: memory_recall {regex} and memory_nap {shared: true} still work', async () => {
  await withCtx([], async ({ ctx, a }) => {
    fill(ctx, a, 3)
    assert.match(await callAs(ctx, a, 'memory_recall', { regex: 'fact 1' }), /fact 1/)
    mem(ctx).append(OWNER, 'o0', 'owner', 1, 'owner'); mem(ctx).append(OWNER, 'o1', 'owner', 2, 'owner')
    assert.match(await callAs(ctx, a, 'memory_nap', { range: '0-1', text: 'sum', shared: true }), /0-1 saved/) // lands on the owner log, not the Bot's
    assert.equal(mem(ctx).node(OWNER, 0, 2), 'sum')
  })
})

test('memory_recall: hybrid by meaning, a regex goes to the regex path, no provider keeps the old behaviour', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [ragPlugin()], { retrieval: 'test' })
  try {
    const a = ctx.agents.ensureMain().id
    mem(ctx).append(a, 'wants to buy a car in spring')
    mem(ctx).append(a, 'allergic to peanuts')
    const rag = ctx.slots.get('retrieval')
    rag.upsert({ id: `memory:${a}:0`, owner: a, kind: 'memory', ref: `${a}:0`, title: 'memory', text: 'wants to buy a car in spring', updatedAt: 1 })
    rag.upsert({ id: `memory:${a}:1`, owner: a, kind: 'memory', ref: `${a}:1`, title: 'memory', text: 'allergic to peanuts', updatedAt: 1 })
    await rag.idle()
    const out = await callAs(ctx, a, 'memory_recall', { query: 'purchase an automobile' })
    assert.match(out, /^#0 \d{4}-\d\d-\d\d wants to buy a car in spring\b/)
    assert.match(out, /\(by meaning and words\)\.$/)
    assert.match(await callAs(ctx, a, 'memory_recall', { query: 'peanut(s)?' }), /#1 .*allergic to peanuts\n1 match/) // hybrid first now; the regex only answers when it finds nothing
  } finally { cleanup() }
})

test('memory_recall: the description and the result line name the engine that is active', async () => {
  for (const [retrieval, plugins, meaning] of [['test', [ragPlugin()], true], ['keyword', undefined, false]] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, plugins as PluginManifest[] | undefined, { retrieval })
    try {
      const a = ctx.agents.ensureMain()
      for (const name of ['memory_recall', 'file_search']) {
        const desc = buildSnapshot(ctx, a, { all: true }).defs.find((d) => d.name === name)!.description
        assert.equal(/meaning/.test(desc), meaning, `${retrieval} ${name}: ${desc}`)
      }
    } finally { cleanup() }
  }
})

test('memory_recall: without a retrieval provider it is the plain word search', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, undefined, { retrieval: 'none' })
  const a = ctx.agents.ensureMain().id
  try {
    mem(ctx).append(a, 'wants to buy a car')
    assert.match(await callAs(ctx, a, 'memory_recall', { query: 'car' }), /#0 .*wants to buy a car\n1 match\./)
  } finally { cleanup() }
})

// ---- audit 1101: A5 wake refresh, A6 recall, A7 capture, A9 backlog, A16 small talk ----
const sysOf = (claude: FakeClaude, i: number) => (claude.calls[i] as TurnRequest).system.map((b) => b.text).join('\n')

test('A5: a note written between turns reaches the next turn; a removed one leaves it', async () => {
  const claude = new FakeClaude([[text('a')], [text('b')], [text('c')]])
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  try {
    await run(ctx, main.id, 'u1', 'hello there my friend')
    const m = ctx.slots.get('memory', { agent: main })
    await m.note(main.id, 'Owner prefers tabs over spaces', { scope: 'bot' })
    await m.note(main.id, 'OWNER-SECRET-REMOVE-ME', { scope: 'bot' })
    await run(ctx, main.id, 'u2', 'second message to the bot')
    assert.match(sysOf(claude, 1), /prefers tabs/)
    assert.doesNotMatch(sysOf(claude, 1), /Your memory is empty/)
    const line = (await m.list({ agentId: main.id, scope: 'bot' })).find((l) => l.text.includes('REMOVE-ME'))!
    await m.remove(line.id)
    await run(ctx, main.id, 'u3', 'third message to the bot')
    assert.doesNotMatch(sysOf(claude, 2), /REMOVE-ME/)
    assert.match(sysOf(claude, 2), /prefers tabs/)
  } finally { cleanup() }
})

test('A5/A8: a purged note leaves the next prompt; a sourced note is marked while present', async () => {
  const claude = new FakeClaude([[text('a')], [text('b')]])
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  try {
    const m = ctx.slots.get('memory', { agent: main })
    await m.note(main.id, 'POISONED-NOTE from webpage', { scope: 'bot', source: 'web:evil' })
    await run(ctx, main.id, 'u1', 'hello there my friend')
    assert.doesNotMatch(sysOf(claude, 0), /POISONED-NOTE/) // M11: outside content is named in the wake, never quoted
    assert.match(sysOf(claude, 0), /\(hidden: noted after reading outside content from web:evil; memory_recall shows it\)/)
    await ctx.plugins.purgeSource('web:evil')
    await run(ctx, main.id, 'u2', 'second message to the bot')
    assert.doesNotMatch(sysOf(claude, 1), /POISONED|web:evil/)
  } finally { cleanup() }
})

test('A6: memory_recall finds a question or a parenthesised sentence; a non-pattern like C++ does not raise; a runaway pattern is cut off', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  try {
    const m = ctx.slots.get('memory', { agent: main })
    await m.note(main.id, 'Nate lives in Boston and works at Acme', { scope: 'bot' })
    await m.note(main.id, `${'a'.repeat(30)}!`, { scope: 'bot' })
    const t = targetOf(ctx, { agentId: main.id, sessionId: main.currentSessionId })
    await ctx.plugins.get('retrieval')!.turnEnd?.(ctx, t, {} as never, {} as never)
    const def = ctx.plugins.get('memory')!.tools.find((d) => d.name === 'memory_recall')!
    const c = { ctx, t, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, toolUseId: 'x' } as never
    for (const q of ['where does Nate live?', 'Nate lives in Boston (where he works)']) assert.match(await def.run({ query: q }, c), /Nate lives in Boston/, q)
    assert.doesNotMatch(await def.run({ query: 'C++ projects' }, c), /Boston/)
    const t0 = Date.now()
    assert.equal(await def.run({ query: '(a+)+$' }, c), 'invalid pattern')
    assert.ok(Date.now() - t0 < 300, `took ${Date.now() - t0} ms`)
  } finally { cleanup() }
})

test('A7: captured facts replace each other instead of piling up, and small talk costs no review', async () => {
  let facts: string[] = []
  const claude = new FakeClaude([[text('a')], [text('b')], [text('c')], [text('d')]], (r) => {
    if (r.source === 'memory-capture') return { facts }
    // a deciding model: any near line about where the owner lives is replaced by the new one
    const old = /^- (\S+): .*(Boston|lives)/m.exec(r.user)?.[1]
    return old ? { op: 'SUPERSEDE', id: old, text: '' } : { op: 'ADD', id: '', text: '' }
  })
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  try {
    await run(ctx, main.id, 'u0', 'hi')
    assert.deepEqual(claude.reviews.map((r) => r.source), [])
    for (const [i, [say, fact]] of ([['I live in Boston', 'Owner lives in Boston'], ['I live in Boston MA', 'The owner lives in Boston, MA'], ['I moved to Denver', 'Owner moved to Denver']] as const).entries()) {
      facts = [fact]
      await run(ctx, main.id, `u${i + 1}`, say)
      // turnEnd capture is fire-and-forget: wait for this fact to land (replacing the last) before the next turn
      const lines = async () => (await ctx.slots.get('memory', { agent: main }).list({ scope: 'owner' })).map((l) => l.text)
      for (let k = 0; k < 500 && (await lines()).join() !== fact; k++) await new Promise((r) => setTimeout(r, 10))
      assert.deepEqual(await lines(), [fact])
    }
  } finally { cleanup() }
})

test('A9: after an import the backlog is summarised server-side; the wake never says "(uncompressed)" and no nap is due', async () => {
  const claude = new FakeClaude([], (r) => (r.source === 'memory-compress' ? { text: `summary of ${r.user.split('\n').length} lines` } : {}))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const id = ctx.agents.ensureMain().id
    for (let i = 0; i < 400; i++) mem(ctx).append(id, `fact number ${i} about the owner`, undefined, 0)
    assert.doesNotMatch(mem(ctx).wake(id, false), /uncompressed/) // even before the summaries exist, the first lines show
    assert.match(mem(ctx).wake(id, false), /fact number 0 about the owner/)
    await compressBacklog(ctx, id)
    assert.equal(mem(ctx).pending(id).length, 0)
    assert.doesNotMatch(mem(ctx).wake(id, true), /uncompressed|Compress memories/)
  } finally { cleanup() }
})

test('A16: "thanks for that" with a second Bot runs no router and no capture review', async () => {
  const claude = new FakeClaude([[text('You are welcome')]], (r) => (r.source === 'main-router' ? { id: 'none', confidence: 0 } : { facts: [] }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.create({ name: 'Researcher', instructions: 'research things' } as never)
    assert.equal(ctx.agents.list().length, 2)
    await run(ctx, main.id, 'u1', 'thanks for that')
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(claude.reviews.map((r) => r.source).filter((s) => s === 'main-router' || s === 'memory-capture'), [])
  } finally { cleanup() }
})

test('HTTP: deleting or editing a memory updates the retrieval index at once, not at the next sweep', async () => {
  await withCtx([], async ({ ctx, a }) => {
    fill(ctx, a, 2)
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}`, 'content-type': 'application/json' }
    const rag = ctx.slots.get('retrieval')
    const l = (await (await app.request(`/api/memories?agentId=${a}`, { headers: h })).json()) as { id: string }[]
    l.forEach((m, i) => rag.upsert({ id: `memory:${m.id}`, owner: a, kind: 'memory', ref: m.id, title: 'memory', text: `fact ${i}`, updatedAt: 1 }))
    const find = async (q: string) => (await rag.search(q, { owners: [a], kinds: ['memory'], k: 5 })).map((x) => x.chunk)
    assert.equal((await find('fact')).length, 2)
    assert.equal((await app.request(`/api/memories/${l[0]!.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ text: 'zeppelin changed' }) })).status, 200)
    assert.deepEqual(await find('zeppelin'), ['zeppelin changed'])
    assert.equal((await app.request(`/api/memories/${l[1]!.id}`, { method: 'DELETE', headers: h })).status, 200)
    assert.deepEqual(await find('fact'), [])
  })
})
