import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, TurnRequest } from './claude.js'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import { kvSet } from './db.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { cover, ENTRY_BYTES, legacy, mem, migrateMemory, OWNER, OWNER_WAKE_LINES, WAKE_LINES } from './plugins/memory/optmem.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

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
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>): Promise<string> => {
  const def = ctx.plugins.get('memory')!.tools.find((t) => t.name === name)!
  const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
  return def.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn } as never)
}
const fill = (ctx: Ctx, a: string, n: number) => {
  for (let i = 0; i < n; i++) mem(ctx).append(a, `fact ${i}`)
}
const nap = async (ctx: Ctx, a: string) => {
  while (mem(ctx).pending(a).length) {
    const [lo, hi] = mem(ctx).pending(a)[0]!
    await call(ctx, a, 'memory_nap', { range: `${lo}-${hi - 1}`, text: `sum ${lo}-${hi - 1}` })
  }
}

test('cover: matches OptMem on small cases and keeps its invariants', () => {
  assert.deepEqual(cover(10, 4), [[0, 4], [4, 8], [8, 9], [9, 10]])
  assert.deepEqual(cover(100, 8), [[0, 64], [64, 80], [80, 88], [88, 92], [92, 96], [96, 98], [98, 99], [99, 100]])
  assert.deepEqual(cover(1000, WAKE_LINES).slice(0, 4), [[0, 64], [64, 128], [128, 160], [160, 192]])
  assert.deepEqual(cover(0, 8), [])
  assert.deepEqual(cover(96, WAKE_LINES), Array.from({ length: 96 }, (_, i) => [i, i + 1])) // fits: verbatim
  for (const T of [97, 150, 300, 1000, 4097]) {
    const c = cover(T, WAKE_LINES)
    assert.ok(c.length <= WAKE_LINES && c[0]![0] === 0 && c.at(-1)![1] === T)
    c.forEach(([lo, hi], i) => {
      const s = hi - lo
      assert.ok((s & (s - 1)) === 0 && lo % s === 0)
      if (i) assert.ok(c[i - 1]![1] === lo && s <= c[i - 1]![1] - c[i - 1]![0])
    })
  }
})

test('note: nap becomes due on the second memory, one merge at a time, with OptMem wording', async () => {
  await withCtx([], async ({ ctx, a }) => {
    assert.equal(await call(ctx, a, 'memory_note', { text: 'one' }), 'Saved as #0.')
    const r = await call(ctx, a, 'memory_note', { text: 'two' })
    assert.match(r, /^Saved as #1\./)
    assert.match(r, /Compress memories #0-1 into one line of at most 280 bytes\.\nKeep what has lasting effect, drop what does not\. Invent nothing\./)
    assert.match(r, /#0 \d{4}-\d\d-\d\d one\n  #1 \d{4}-\d\d-\d\d two/)
    const r3 = await call(ctx, a, 'memory_nap', { range: '0-1', text: 'one and two' })
    assert.match(r3, /^0-1 saved\.\nNothing left to compress\./)
    await call(ctx, a, 'memory_note', { text: 'three' })
    const r4 = await call(ctx, a, 'memory_note', { text: 'four' })
    assert.match(r4, /#2-3/)
    assert.match(r4, /\n1 compression remains after this one\.\nCall memory_nap \{range: "2-3"/)
    const r5 = await call(ctx, a, 'memory_nap', { range: '2-3', text: 'three and four' })
    assert.match(r5, /Compress memories #0-3[\s\S]*#0 \S+ one\n {2}#1 \S+ two\n {2}#2 \S+ three\n {2}#3 \S+ four/)
  })
})

test('nap validation: shape, order, size, settled blocks', async () => {
  await withCtx([], async ({ ctx, a }) => {
    fill(ctx, a, 4)
    const nap = (range: string, t = 'ok') => call(ctx, a, 'memory_nap', { range, text: t })
    await assert.rejects(nap('1-2'), /not a block/)
    await assert.rejects(nap('x'), /not a block id/)
    await assert.rejects(nap('2-3'), /not due.*next is 0-1/)
    await assert.rejects(nap('0-3'), /not due/)
    await assert.rejects(nap('0-1', 'a'.repeat(ENTRY_BYTES + 1)), /Too long/)
    await assert.rejects(nap('0-1', 'two\nlines'), /one line/)
    await assert.rejects(nap('0-1', ' '), /Empty/)
    assert.equal(mem(ctx).node(a, 0, 2), undefined)
    await nap('0-1')
    assert.match(await nap('0-1'), /already settled/)
    await assert.rejects(call(ctx, a, 'memory_note', { text: 'é'.repeat(141) }), /Too long: 282 bytes/)
  })
})

test('wake: verbatim when it fits, collapsed into summaries past the budget; pending nap included on request', async () => {
  await withCtx([], async ({ ctx, a }) => {
    assert.match(mem(ctx).wake(a), /memory is empty/)
    fill(ctx, a, 4)
    const small = mem(ctx).wake(a)
    assert.match(small, /#3 \d{4}-\d\d-\d\d fact 3/)
    assert.match(small, /Compress memories #0-1/)
    assert.doesNotMatch(mem(ctx).wake(a, false), /Compress memories/)
    await nap(ctx, a)
    fill(ctx, a, 200)
    await nap(ctx, a)
    const w = mem(ctx).wake(a, false).split('\n')
    assert.equal(w.length - 1, WAKE_LINES)
    assert.match(w[1]!, /^#0-\d+ sum 0-/)
    assert.match(w.at(-1)!, /^#203 .* fact 199$/)
  })
})

test('recall regex, zoom, forget', async () => {
  await withCtx([], async ({ ctx, a }) => {
    mem(ctx).append(a, 'Owner likes Tea')
    mem(ctx).append(a, 'Owner lives in Berlin')
    mem(ctx).append(a, 'Boxes are linux')
    mem(ctx).append(a, 'Tea again')
    assert.match(await call(ctx, a, 'memory_recall', { regex: 'tea' }), /#0 .*Owner likes Tea\n#3 .*Tea again\n2 matches\./)
    assert.equal(await call(ctx, a, 'memory_recall', { regex: 'zzz' }), 'No match.')
    await assert.rejects(call(ctx, a, 'memory_recall', { regex: '(' }), /bad regex/)
    await nap(ctx, a)
    const z = await call(ctx, a, 'memory_zoom', { range: '0-3' })
    assert.equal(z, '#0-1 sum 0-1\n#2-3 sum 2-3')
    assert.match(await call(ctx, a, 'memory_zoom', { range: '0-1' }), /^#0 .*Tea\n#1 .*Berlin$/)
    await assert.rejects(call(ctx, a, 'memory_zoom', { range: '8-9' }), /beyond/)
    // forget drops the node and its ancestors, and asks for it again
    const f = await call(ctx, a, 'memory_forget', { range: '0-1' })
    assert.match(f, /Forgot 2 summaries, from 0-1 up\./)
    assert.match(f, /Compress memories #0-1/)
    assert.deepEqual(mem(ctx).pending(a), [[0, 2], [0, 4]])
    assert.equal(mem(ctx).node(a, 2, 4), 'sum 2-3')
    await assert.rejects(call(ctx, a, 'memory_forget', { range: '0-1' }), /No summary/)
  })
})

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
    assert.deepEqual(mem(ctx).pending(a), [[0, 2], [0, 4]])
    assert.equal(mem(ctx).node(a, 2, 4), 'sum 2-3') // untouched
    assert.doesNotMatch(mem(ctx).wake(a), /from the web/)
    assert.equal(await call(ctx, a, 'memory_recall', { regex: 'web' }), 'No match.')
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
    assert.equal(mem(ctx).node(a, 0, 2), undefined)
    assert.equal((await app.request(`/api/memories/${l[0]!.id}`, { method: 'DELETE', headers: h })).status, 404)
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

test('migration: live legacy memories become the log once, pinned last', async () => {
  await withCtx([], async ({ ctx, a }) => {
    const put = (id: string, t: number, o: object = {}) => legacy(ctx).put({ id, agentId: a, text: `m${id}`, createdAt: t, ...o })
    put('1', 30)
    put('2', 10, { pinned: true })
    put('3', 20)
    put('4', 5, { invalidAt: 6 })
    put('5', 40, { source: 'web' })
    legacy(ctx).put({ id: '6', agentId: a, text: 'x'.repeat(400) + '\nz', createdAt: 50 })
    ctx.agents.update(a, { plugins: ['core'] })
    migrateMemory(ctx)
    const l = mem(ctx).list(a)
    assert.deepEqual(l.slice(0, 4).map((m) => m.text), ['m3', 'm1', 'm5', 'x'.repeat(277) + '…'])
    assert.equal(l[4]!.text, 'm2') // pinned last
    assert.equal(l[2]!.source, 'web')
    assert.equal(l.length, 5)
    assert.ok(Buffer.byteLength(l[3]!.text) <= ENTRY_BYTES)
    assert.equal(legacy(ctx).list().length, 6) // old collection kept
    assert.ok(ctx.agents.get(a)!.plugins!.includes('memory'))
    migrateMemory(ctx)
    assert.equal(mem(ctx).len(a), 5) // once
  })
})

test('turns: wake is its own system block after the persona; sub-agents get no memory tools or wake', async () => {
  const script: Script = [
    [toolUse('k1', 'task', { description: 'dig', prompt: 'look' })],
    [text('child done')],
    [text('ok')],
  ]
  await withCtx(script, async ({ ctx, claude, a }) => {
    mem(ctx).append(a, 'Owner is a vegetarian')
    await run(ctx, a, 'm1', 'go')
    const parent = claude.calls[0]!
    const pn = parent.tools.map((t) => (t as { name: string }).name)
    assert.ok(pn.includes('memory_note') && pn.includes('memory_recall'))
    assert.equal(parent.system.length, 3)
    assert.match((parent.system[1] as { text: string }).text, /^Your name is/)
    assert.ok((parent.system[1] as { cache_control?: unknown }).cache_control)
    assert.match((parent.system[2] as { text: string }).text, /^Your memory, oldest first[\s\S]*vegetarian/)
    assert.equal((parent.system[2] as { cache_control?: unknown }).cache_control, undefined)
    const child = claude.calls[1]!
    assert.ok(!child.tools.some((t) => /^memory_/.test((t as { name: string }).name)))
    assert.doesNotMatch(JSON.stringify(child.system), /vegetarian|Your memory, oldest first/)
    // a Bot without the plugin has no wake either
    ctx.agents.update(a, { plugins: ['core'] })
    claude['script'].push([text('plain')])
    await run(ctx, a, 'm2', 'again')
    assert.equal(claude.calls.at(-1)!.system.length, 2)
    assert.equal(out(ctx, a, 'k1')?.status, 'done')
  })
})

// ---- shared owner memory ----
const callAs = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, o: { tainted?: boolean; source?: 'user' | 'routine' | 'heartbeat' | 'task'; sources?: string[]; isChild?: boolean } = {}): Promise<string> => {
  const def = ctx.plugins.get('memory')!.tools.find((t) => t.name === name)!
  const turn = { quiet: false, tainted: !!o.tainted, sources: new Set(o.sources ?? []), source: o.source ?? 'user' }
  return def.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source: turn.source, isChild: !!o.isChild } as never)
}
const sysText = async (ctx: Ctx, a: string, child = false) => {
  const ag = ctx.agents.get(a)!
  return (await buildSystem(ctx, ag, buildSnapshot(ctx, ag, child ? { child: true } : {}))).map((b) => b.text).join('\n---\n')
}

test('shared note: accepted only in a clean owner turn, else saved to the Bot with the reason', async () => {
  await withCtx([], async ({ ctx, a }) => {
    assert.match(await callAs(ctx, a, 'memory_note', { text: 'Name is Ada', shared: true }), /^Saved to shared owner memory as #0/)
    assert.deepEqual(mem(ctx).list(OWNER).map((m) => [m.text, m.by, m.scope]), [['Name is Ada', a, 'owner']])
    const cases: [string, Parameters<typeof callAs>[4], RegExp][] = [
      ['tainted', { tainted: true }, /untrusted content/],
      ['sources', { sources: ['web'] }, /untrusted content/],
      ['routine', { source: 'routine' }, /not started by the owner/],
      ['heartbeat', { source: 'heartbeat' }, /not started by the owner/],
      ['task', { source: 'task' }, /not started by the owner/],
      ['child', { isChild: true, source: 'task' }, /not started by the owner/],
    ]
    for (const [n, o, re] of cases) assert.match(await callAs(ctx, a, 'memory_note', { text: `from ${n}`, shared: true }, o), re, n)
    assert.equal(mem(ctx).len(OWNER), 1)
    assert.deepEqual(mem(ctx).list(a).map((m) => m.text), cases.map(([n]) => `from ${n}`))
    assert.match(await callAs(ctx, a, 'memory_note', { text: 'plain' }), /^Saved as #6/)
  })
})

test('shared naps/forget follow the same gate; nap prompt names shared: true', async () => {
  await withCtx([], async ({ ctx, a }) => {
    await callAs(ctx, a, 'memory_note', { text: 'one', shared: true })
    const r = await callAs(ctx, a, 'memory_note', { text: 'two', shared: true })
    assert.match(r, /memory_nap \{range: "0-1", text: "<your line>", shared: true\}/)
    assert.match(await callAs(ctx, a, 'memory_nap', { range: '0-1', text: 's', shared: true }, { source: 'routine' }), /^Skipped/)
    assert.equal(mem(ctx).node(OWNER, 0, 2), undefined)
    assert.match(await callAs(ctx, a, 'memory_nap', { range: '0-1', text: 's', shared: true }), /saved/)
    assert.equal(mem(ctx).node(OWNER, 0, 2), 's')
    assert.match(await callAs(ctx, a, 'memory_zoom', { range: '0-1', shared: true }), /one/)
    assert.match(await callAs(ctx, a, 'memory_forget', { range: '0-1', shared: true }, { tainted: true }), /^Skipped/)
    assert.match(await callAs(ctx, a, 'memory_recall', { regex: 'two' }), /Shared \(owner\):\n#1/)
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

test('shared wake budget is 24 lines', async () => {
  await withCtx([], async ({ ctx }) => {
    for (let i = 0; i < 60; i++) mem(ctx).append(OWNER, `f${i}`)
    assert.ok(mem(ctx).wake(OWNER, false).split('\n').length <= 1 + OWNER_WAKE_LINES)
  })
})

test('migration: profile text becomes shared lines once (lines, then sentences, <=280 bytes)', async () => {
  await withCtx([], async ({ ctx }) => {
    const long = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} is here.`).join(' ')
    ctx.settings.put({ loop: { profile: `Name: Ada\n- Lives in Lisbon\n\n${long}` } })
    kvSet(ctx.db, 'memory.owner_migrated', '')
    migrateMemory(ctx)
    const l = mem(ctx).list(OWNER)
    assert.deepEqual(l.slice(0, 2).map((m) => m.text), ['Name: Ada', 'Lives in Lisbon'])
    assert.ok(l.length > 3 && l.every((m) => Buffer.byteLength(m.text) <= ENTRY_BYTES && m.by === 'owner'))
    migrateMemory(ctx)
    ctx.settings.put({ loop: { profile: 'Changed later' } })
    migrateMemory(ctx)
    assert.equal(mem(ctx).len(OWNER), l.length) // guarded by the flag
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
    assert.equal(mem(ctx).node(OWNER, 0, 2), undefined)
    assert.doesNotMatch(mem(ctx).wake(OWNER, false), /Likes tea/)
  })
})
