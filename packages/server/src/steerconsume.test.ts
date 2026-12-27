import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, Msg } from './claude.js'
import { kvSet } from './db.js'
import { createApp } from './http.js'
import { ack } from './plugins/steerack/ack.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

// A message sent while a Bot works must leave the Queued state exactly once it is read (mid-turn or as the next turn), stay that way after a reload, and never be sent twice by Send now.
type Ctx = ReturnType<typeof makeCtx>['ctx']
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { queue?: boolean; now?: boolean; attachments?: string[]; sessionId?: string } = {}) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const flags = (ctx: Ctx, id: string) => { const b = ctx.tx.get(id)!.body; assert.equal(b.kind, 'user_message'); return b as Extract<typeof b, { kind: 'user_message' }> }
const waiting = (ctx: Ctx, agentId: string) => ctx.tx.waitingMessages(agentId).map((e) => e.entryId)
const blocksOf = (m: Msg): Block[] => (typeof m.content === 'string' ? [{ type: 'text', text: m.content } as Block] : (m.content as Block[]))
const timesSeen = (claude: FakeClaude, words: string) => claude.calls.at(-1)!.messages.flatMap(blocksOf).filter((b) => b.type === 'text' && (b as { text: string }).text.includes(words)).length
const slowTool = (ms: number) => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'acme_slow', description: 'slow', required: [], properties: {}, readOnly: true, summary: () => 's', run: () => new Promise<string>((res) => setTimeout(() => res('done'), ms)) }],
})
function setup(script: ConstructorParameters<typeof FakeClaude>[0], ms = 300) {
  const claude = new FakeClaude(script)
  const made = makeCtx(claude, new FakeBox(), [slowTool(ms) as never])
  const main = made.ctx.agents.ensureMain()
  made.ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  return { claude, ...made, main }
}

test('mid-turn steer: read once, no longer waiting, and Send now afterwards is refused without a second send', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('on it')]])
  try {
    await send(ctx, main.id, 'a', 'find a seller')
    await waitFor(() => claude.calls.length === 1)
    assert.equal((await send(ctx, main.id, 's1', 'go lowball him')).mode, 'steered')
    assert.equal(flags(ctx, 's1').steering, true)
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 's1').steering, false)
    assert.equal(timesSeen(claude, 'go lowball him'), 1)
    assert.deepEqual(waiting(ctx, main.id), [])
    const calls = claude.calls.length
    assert.equal(await ctx.loop.queued(main.id, 's1', 'now'), false)
    assert.equal(ctx.loop.isBusy(main.id), false)
    assert.equal(claude.calls.length, calls, 'nothing sent again')
    assert.equal(await ctx.loop.sendPrompt({ agentId: main.id, messageId: 's1', text: 'go lowball him' }).then(() => claude.calls.length), calls, 'a resend of the same id is deduped')
  } finally { cleanup() }
})

test('next-turn queued message: taken up by the next turn, no longer waiting, Send now refused', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('first done')], [text('second done')]])
  try {
    await send(ctx, main.id, 'a', 'first')
    await waitFor(() => claude.calls.length === 1)
    assert.equal((await send(ctx, main.id, 'q1', 'then this', { queue: true })).mode, 'queued')
    assert.equal(flags(ctx, 'q1').queued, true)
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 'q1').queued, false)
    assert.equal(typeof flags(ctx, 'q1').deliveredSeq, 'number')
    assert.equal(claude.calls.length, 3)
    assert.equal(timesSeen(claude, 'then this'), 1)
    assert.equal(await ctx.loop.queued(main.id, 'q1', 'now'), false)
    assert.equal(claude.calls.length, 3)
  } finally { cleanup() }
})

test('a steer acknowledgement is tagged ack (not an answer) and does not mark the steer read', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]], 400)
  try {
    claude.reviewer = () => ({ ack: 'Got it, finding the seller on eBay.' })
    await send(ctx, main.id, 'a', 'shop on amazon')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'look on ebay instead')
    await ack(ctx, { agentId: main.id, sessionId: main.currentSessionId, since: 0, messageId: 's1', text: 'look on ebay instead' })
    const a = ctx.tx.page(main.id).find((e) => e.body.kind === 'assistant_text' && e.body.text.startsWith('Got it'))
    assert.ok(a && a.body.kind === 'assistant_text' && a.body.ack === true && a.body.replyTo === 's1')
    assert.equal(flags(ctx, 's1').steering, true, 'still waiting: the model has not read it')
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 's1').steering, false)
  } finally { cleanup() }
})

test('reload: a consumed steer is not resurrected, and no turn replays it', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'and this')
    await ctx.loop.idle(main.id)
    const calls = claude.calls.length
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, calls)
    const b = flags(ctx, 's1')
    assert.ok(!b.steering && !b.queued && !b.unsent)
  } finally { cleanup() }
})

const post = (ctx: Ctx, agentId: string, id: string, action: string) =>
  createApp(ctx, 'tok').request(`/api/queued/${id}`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ agentId, action }) })

test('a waiting flag no queue holds is settled when the run ends: read becomes a normal bubble, never read becomes Not sent', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    // Simulate a path that lost the flags' clearing: the running turn's own message (its id is in history) and an orphan nobody holds.
    ctx.tx.update('a', { steering: true })
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'orphan words', initiator: 'user', steering: true }, undefined, 'orph')
    await ctx.loop.idle(main.id)
    assert.ok(!flags(ctx, 'a').steering && !flags(ctx, 'a').unsent && flags(ctx, 'a').read)
    assert.ok(!flags(ctx, 'orph').steering && flags(ctx, 'orph').unsent)
    assert.deepEqual(waiting(ctx, main.id), [])
  } finally { cleanup() }
})

test('read is told by message id, not by the words: an unread "yes" is Not sent even though an earlier "yes" was read', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'yes')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'yes') // a steer the model reads: its words are in history too
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'yes', initiator: 'user', queued: true }, undefined, 'lost')
    await ctx.loop.idle(main.id)
    assert.ok(!flags(ctx, 's1').unsent && !flags(ctx, 's1').steering)
    assert.equal(flags(ctx, 'lost').queued, false)
    assert.equal(flags(ctx, 'lost').unsent, true)
  } finally { cleanup() }
})

test('a steer that was read stays read after its history is gone (compacted or cut), at run end, on Send now and after a restart', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')], [text('again')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'and this')
    await ctx.loop.idle(main.id)
    ctx.msgs.clear(main.currentSessionId)
    for (const settle of [() => ctx.loop.queued(main.id, 's1', 'now'), async () => { await send(ctx, main.id, 'b', 'more'); await ctx.loop.idle(main.id) }, async () => ctx.loop.resume()]) {
      ctx.tx.update('s1', { steering: true })
      await settle()
      assert.equal(flags(ctx, 's1').steering, false)
      assert.ok(!flags(ctx, 's1').unsent)
    }
    assert.equal(timesSeen(claude, 'and this'), 0) // never sent again
  } finally { cleanup() }
})

test('Send now on a stale Queued bubble settles it, sends nothing and answers quietly; Don\'t send, Edit and Remove are refused only for a read one', async () => {
  const { claude, ctx, cleanup, main } = setup([[text('hi')]])
  try {
    await send(ctx, main.id, 'a', 'hello')
    await ctx.loop.idle(main.id)
    const calls = claude.calls.length
    const orphan = (id: string) => ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'hello', initiator: 'user', queued: true }, undefined, id)
    // read already
    ctx.tx.update('a', { steering: true })
    const r = await post(ctx, main.id, 'a', 'now')
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { ok: true, waiting: false })
    assert.ok(!flags(ctx, 'a').steering && !flags(ctx, 'a').unsent)
    assert.equal((await post(ctx, main.id, 'a', 'now')).status, 200) // a second press is quiet too
    assert.equal((await post(ctx, main.id, 'a', 'cancel')).status, 409) // too late to take it back: say so
    for (const act of ['edit', 'remove']) assert.match(((await (await post(ctx, main.id, 'a', act)).json()) as { error: string }).error, /Already sent/)
    // never read, held by nothing
    orphan('o1'); orphan('o2'); orphan('o3')
    assert.equal((await post(ctx, main.id, 'o1', 'now')).status, 200)
    assert.equal((await post(ctx, main.id, 'o2', 'cancel')).status, 200)
    const e = await post(ctx, main.id, 'o3', 'edit')
    assert.equal(e.status, 409)
    assert.doesNotMatch(((await e.json()) as { error: string }).error, /Already sent/) // the Bot never read it
    for (const id of ['o1', 'o2', 'o3']) assert.deepEqual([flags(ctx, id).queued, flags(ctx, id).unsent], [false, true], id)
    // not this Bot's message, or no such message: still an error
    assert.equal((await post(ctx, main.id, 'nope', 'now')).status, 409)
    assert.equal((await post(ctx, 'someone-else', 'a', 'now')).status, 409)
    assert.equal(claude.calls.length, calls, 'nothing was sent')
    assert.equal(ctx.loop.isBusy(main.id), false)
  } finally { cleanup() }
})

test('a waiting message handed over by a preempted run is not called Not sent while the new send waits for that run to stop', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('new done')], [text('waiting done')]], 5000)
  try {
    const sid = main.currentSessionId
    // a restart mid-routine with an owner message waiting: the routine turn resumes and the message waits behind it
    ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: 'routine prompt' }] })
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: sid, source: 'routine' }))
    ctx.tx.add(main.id, sid, { kind: 'user_message', text: 'waiting words', initiator: 'user', queued: true }, undefined, 'q1')
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 'q1', text: 'waiting words', initiator: 'user', at: Date.now(), held: true, sid }]))
    ctx.loop.resume()
    await waitFor(() => claude.calls.length === 1)
    const seen: unknown[] = []
    ctx.hub.subscribe((ch, p) => { const e = p as { entryId?: string; body?: { unsent?: boolean } }; if (ch === 'entry' && e.entryId === 'q1') seen.push(e.body?.unsent) })
    await send(ctx, main.id, 'b', 'new owner message') // preempts the routine turn and takes its queue over
    await ctx.loop.idle(main.id)
    assert.equal(timesSeen(claude, 'waiting words'), 1)
    assert.ok(!flags(ctx, 'q1').queued && !flags(ctx, 'q1').unsent)
    assert.ok(seen.length && seen.every((x) => !x), 'never shown as Not sent on the way')
  } finally { cleanup() }
})

test('read says when the model met a steer, for every way it gets there: at the boundary, sent now while it waits, and sent now from the start', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [toolUse('t2', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 'plain', 'plain words')
    await send(ctx, main.id, 'later', 'later words')
    assert.equal(await ctx.loop.queued(main.id, 'later', 'now'), true)
    const placed = flags(ctx, 'later').deliveredSeq
    await send(ctx, main.id, 'cut', 'cut words', { now: true })
    // the tool still runs, so nothing is read; the two sent now already look like normal bubbles
    assert.deepEqual(['plain', 'later', 'cut'].map((id) => [!!flags(ctx, id).steering, !!flags(ctx, id).read]), [[true, false], [false, false], [false, false]])
    await waitFor(() => claude.calls.length === 2) // read, and the Bot is in its next long tool: no reply yet
    for (const w of ['plain words', 'later words', 'cut words']) assert.equal(timesSeen(claude, w), 1, w)
    for (const id of ['plain', 'later', 'cut']) assert.deepEqual([!!flags(ctx, id).steering, flags(ctx, id).read], [false, true], id)
    assert.equal(flags(ctx, 'later').deliveredSeq, placed, 'it stays where the owner sent it')
    assert.equal(flags(ctx, 'a').read, undefined, 'a message that started its turn never waited')
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('a steer the restart turned into an ordinary message is marked read when its turn takes it up', async () => {
  const { claude, ctx, cleanup, main } = setup([[text('done')]])
  try {
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'before the restart', initiator: 'user', steering: true }, undefined, 's1')
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 's1', text: 'before the restart', initiator: 'user', at: Date.now(), steer: true, sid: main.currentSessionId }]))
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    assert.equal(timesSeen(claude, 'before the restart'), 1)
    assert.deepEqual([flags(ctx, 's1').steering, flags(ctx, 's1').read], [false, true])
  } finally { cleanup() }
})

for (const act of ['cancel', 'now', 'edit', 'another thread ending'] as const) {
  test(`two steers read together, the first with a slow attachment: "${act}" meanwhile does not call the second one Not sent`, async () => {
    let load!: () => void
    const loaded = new Promise<void>((r) => { load = r })
    let loading = false
    const claude = new FakeClaude(act === 'another thread ending' ? [[toolUse('t1', 'acme_slow', {})], [text('thread done')], [text('done')]] : [[toolUse('t1', 'acme_slow', {})], [text('done')]])
    const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [{
      ...slowTool(300),
      ownsSession: (_c: Ctx, sid: string) => sid === 'thr1',
      claimAttachments: (_c: Ctx, _a: string, ids: string[]) => ids.map((id) => ({ id, name: 'a.txt', size: 1, kind: 'text' })),
      attachments: async () => { loading = true; await loaded; return { native: [], history: [] } },
    } as never])
    const list = ctx.plugins.list.bind(ctx.plugins)
    ctx.plugins.list = () => [...list()].sort((a, b) => Number(b.id === 'acme') - Number(a.id === 'acme')) // this plugin's attachments hook, not the built-in one
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => claude.calls.length === 1)
      await send(ctx, main.id, 's1', 'first words', { attachments: ['f1'] })
      await send(ctx, main.id, 's2', 'second words')
      await waitFor(() => loading)
      if (act === 'another thread ending') {
        await send(ctx, main.id, 'other', 'thread question', { sessionId: 'thr1' })
        await waitFor(() => claude.calls.length === 2 && !(ctx.loop as unknown as { runs: Map<string, unknown> }).runs.has('thr1'))
      } else assert.equal((await post(ctx, main.id, 's2', act)).status, act === 'now' ? 200 : 409) // the turn has it: too late to take back
      load()
      await ctx.loop.idle(main.id)
      assert.equal(timesSeen(claude, 'second words'), 1)
      assert.deepEqual([flags(ctx, 's2').steering, flags(ctx, 's2').read, !!flags(ctx, 's2').unsent], [false, true, false])
    } finally { load(); cleanup() }
  })
}
