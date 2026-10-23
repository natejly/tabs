import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody } from '@grokbot/protocol'
import type { Block, Msg } from './claude.js'
import { createApp } from './http.js'
import { kvSet } from './db.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { holdSend, outbox } from './plugins/google/outbox.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { Target } from './tools/types.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { initiator?: 'routine' | 'task' | 'user'; queue?: boolean } = {}) =>
  ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const bodies = (ctx: Ctx, id: string): EntryBody[] => ctx.tx.page(id).map((e: Entry) => e.body)
const pendingApprovals = (ctx: Ctx, id: string) => bodies(ctx, id).filter((b) => b.kind === 'approval' && b.status === 'pending')
const lastUser = (req: { messages: Msg[] }) => req.messages.at(-1)!.content as Block[]
const NOTE = (m: string) => `The owner didn't approve this. Instead they said: ${m}`

/** A claude whose first `n` calls wait on the returned release. */
function slowClaude(script: ConstructorParameters<typeof FakeClaude>[0], holdCall = 0) {
  const claude = new FakeClaude(script)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (claude.calls.length === holdCall) await gate
    return orig(req, h)
  }
  return { claude, release }
}

/** A box whose exec waits for release, to hold a tool mid-run. */
class SlowBox extends FakeBox {
  release!: () => void
  private gate = new Promise<void>((r) => (this.release = r))
  aborted = false
  override async exec(a: string, command: string, o?: { signal?: AbortSignal }) {
    this.commands.push(command)
    o?.signal?.addEventListener('abort', () => { this.aborted = true; this.release() }, { once: true })
    await this.gate
    return { output: `ran: ${command}\n`, exitCode: 0 }
  }
}

test('steer: owner message declines a pending card and the SAME turn continues with it', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('ok, B')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'do A')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    assert.equal((await send(ctx, main.id, 's1', 'do B instead')).mode, 'steered')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2) // one turn, two model steps
    assert.deepEqual(claude.calls.map((c) => c.source), ['user', 'user'])
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; is_error?: boolean; text?: string }[]
    assert.equal(blocks.length, 1) // the note carries the message; not repeated as a second block
    assert.equal(blocks[0].content, NOTE('do B instead'))
    assert.equal(blocks[0].is_error, true)
    const bs = bodies(ctx, main.id)
    const card = bs.find((b) => b.kind === 'approval')!
    assert.ok(card.kind === 'approval' && card.status === 'skipped' && card.decidedBy === 'user')
    const tool = bs.find((b) => b.kind === 'tool_call')!
    assert.ok(tool.kind === 'tool_call' && tool.status === 'cancelled' && tool.output === NOTE('do B instead'))
    // transcript order: owner message, tool card, approval, steer message, reply
    assert.deepEqual(bs.map((b) => b.kind), ['user_message', 'tool_call', 'approval', 'user_message', 'assistant_text'])
    const steered = bs[3]
    assert.ok(steered.kind === 'user_message' && steered.text === 'do B instead' && !steered.steering) // chip gone once picked up
  } finally {
    cleanup()
  }
})

test('steer: typing "yes" never approves; the action needs its own card', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [toolUse('t2', 'host_shell', { command: 'rm x' })]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    await send(ctx, main.id, 's1', 'yes')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1 && bodies(ctx, main.id).filter((b) => b.kind === 'approval').length === 2)
    const cards = bodies(ctx, main.id).filter((b) => b.kind === 'approval')
    assert.ok(cards[0].kind === 'approval' && cards[0].status === 'skipped')
    assert.ok(cards[1].kind === 'approval' && cards[1].status === 'pending') // re-proposed as a fresh card
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('steer: first resolution wins, in both orders', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const gate = () => {
      const e = ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
      return ctx.approvals.gate({ t, surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal: new AbortController().signal })
    }
    const id = () => (pendingApprovals(ctx, agent.id).at(-1) as { approvalId: string }).approvalId
    // approve first: the steer does not touch the settled card
    let p = gate()
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    const a = id()
    assert.equal(ctx.approvals.resolve(a, 'allow-once'), true)
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm1', text: 'stop' }), 0)
    assert.deepEqual(await p, { ok: true, authorizedBy: 'approval' })
    ctx.approvals.clearSteers(agent.id)
    // steer first: a late approve is refused
    p = gate()
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    const b = id()
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm2', text: 'no' }), 1)
    assert.equal(ctx.approvals.resolve(b, 'allow-once'), false)
    assert.deepEqual(await p, { ok: false, reason: NOTE('no'), steered: true })
    const cards = bodies(ctx, agent.id).filter((x) => x.kind === 'approval')
    assert.deepEqual(cards.map((c) => c.kind === 'approval' && c.status), ['approved', 'skipped'])
  } finally {
    cleanup()
  }
})

test('steer: a card requested after the steer arrived (race window) is declined at once', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    ctx.approvals.steer(agent.id, { id: 'm1', text: 'one' })
    ctx.approvals.steer(agent.id, { id: 'm2', text: 'two' })
    const e = ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
    const r = await ctx.approvals.gate({ t, surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal: new AbortController().signal })
    assert.deepEqual(r, { ok: false, reason: NOTE('one\n\ntwo'), steered: true })
  } finally {
    cleanup()
  }
})

test('steer: vault-strict and Touch ID approvals (and subagent sessions) are declined, never approved', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const child: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: `${agent.currentSessionId}:sub` }
    const e = ctx.tx.add(agent.id, child.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'vault_use', input: {}, status: 'running', startedAt: 0 })
    const p = ctx.approvals.gate({ t: child, surface: 'outbound', toolName: 'vault_use', toolUseId: 'tu', toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal: new AbortController().signal, strict: true, strength: 'touchid', verify: () => true, source: 'user' })
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm1', text: 'later' }), 1)
    assert.deepEqual(await p, { ok: false, reason: NOTE('later'), steered: true })
    const card = bodies(ctx, agent.id).find((b) => b.kind === 'approval')!
    assert.ok(card.kind === 'approval' && card.status === 'skipped' && card.strength === 'touchid')
  } finally {
    cleanup()
  }
})

test('steer: a busy turn takes the message after the running tool finishes, never mid-tool', async () => {
  const box = new SlowBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('adjusted')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => box.commands.length === 1) // tool is running
    const r = await send(ctx, main.id, 's1', 'use /tmp instead')
    assert.equal(r.mode, 'steered')
    const chip = ctx.tx.get('s1')!.body
    assert.ok(chip.kind === 'user_message' && chip.steering === true)
    assert.equal(claude.calls.length, 1) // nothing reaches the model while the tool runs
    box.release()
    await ctx.loop.idle(main.id)
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; text?: string; is_error?: boolean }[]
    assert.equal(blocks[0].type, 'tool_result')
    assert.ok(!blocks[0].is_error && /ran: ls/.test(blocks[0].content!)) // the tool completed normally
    assert.deepEqual(blocks[1], { type: 'text', text: 'use /tmp instead' })
    const after = ctx.tx.get('s1')!.body
    assert.ok(after.kind === 'user_message' && !after.steering)
  } finally {
    cleanup()
  }
})

test('steer: a message during a model step skips that step\'s tools (they have not run) and is delivered', async () => {
  const box = new FakeBox()
  const { claude, release } = slowClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 's1', 'wait, no')).mode, 'steered')
    release()
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, [])
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; text?: string; is_error?: boolean }[]
    assert.ok(blocks[0].type === 'tool_result' && blocks[0].is_error && /Not run/.test(blocks[0].content!))
    assert.deepEqual(blocks[1], { type: 'text', text: 'wait, no' })
  } finally {
    cleanup()
  }
})

test('steer: a message during the final reply continues the turn instead of waiting behind it', async () => {
  const { claude, release } = slowClaude([[text('done')], [text('redone')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'hi')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    await send(ctx, main.id, 's1', 'also this')
    release()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.deepEqual(lastUser(claude.calls[1]), [{ type: 'text', text: 'also this' }])
  } finally {
    cleanup()
  }
})

test('steer: several messages in a row arrive together, in order, once', async () => {
  const box = new SlowBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => box.commands.length === 1)
    for (const n of ['one', 'two', 'three']) await send(ctx, main.id, `s-${n}`, n)
    box.release()
    await ctx.loop.idle(main.id)
    const texts = (lastUser(claude.calls[1]) as unknown as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text)
    assert.deepEqual(texts, ['one', 'two', 'three'])
    assert.equal(claude.calls.length, 2) // no extra turn afterwards
  } finally {
    cleanup()
  }
})

test('steer: messages during a pending card are all delivered; later ones after the note', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'x' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    await send(ctx, main.id, 's1', 'first')
    await send(ctx, main.id, 's2', 'second')
    await ctx.loop.idle(main.id)
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; text?: string }[]
    assert.equal(blocks[0].content, NOTE('first'))
    assert.deepEqual(blocks.slice(1), [{ type: 'text', text: 'second' }]) // 'first' was already in the note
  } finally {
    cleanup()
  }
})

test('steer: Alt+Enter (queue) keeps today\'s behaviour', async () => {
  const { claude, release } = slowClaude([[text('1')], [text('2')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'one')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 'b', 'two', { queue: true })).mode, 'queued')
    const b = ctx.tx.get('b')!.body
    assert.ok(b.kind === 'user_message' && !b.steering)
    release()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.equal(claude.calls[1].messages.length, 3) // a second turn: user, assistant, user
  } finally {
    cleanup()
  }
})

test('steer: non-owner initiators never steer and keep the queue', async () => {
  const claude = new FakeClaude([[text('1')], [text('2')], [text('3')]])
  const orig = claude.stream.bind(claude)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  claude.stream = async (req, h) => {
    if (claude.calls.length === 0) await gate
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'owner')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 'r', 'routine', { initiator: 'routine' })).mode, 'queued')
    assert.equal((await send(ctx, main.id, 'k', 'task', { initiator: 'task' })).mode, 'queued')
    for (const id of ['r', 'k']) {
      const b = ctx.tx.get(id)!.body
      assert.ok(b.kind === 'user_message' && !b.steering)
    }
    release()
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls.map((c) => c.source), ['user', 'task', 'routine']) // P1 order, each its own turn
  } finally {
    cleanup()
  }
})

test('steer: an owner message into a routine run still preempts it (P1)', async () => {
  const claude = new FakeClaude([[], [text('hi')]])
  const orig = claude.stream.bind(claude)
  let hung = 0
  claude.stream = async (req, h) => {
    if (hung++ === 0) return new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'r1', 'job', { initiator: 'routine' })
    await waitFor(() => hung === 1)
    assert.equal((await send(ctx, main.id, 'u1', 'hello')).mode, 'started')
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls.map((c) => c.source), ['user'])
  } finally {
    cleanup()
  }
})

test('steer: idempotent per messageId', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'x' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    await send(ctx, main.id, 's1', 'B')
    await send(ctx, main.id, 's1', 'B')
    await ctx.loop.idle(main.id)
    assert.equal(bodies(ctx, main.id).filter((b) => b.kind === 'user_message').length, 2)
    assert.equal(claude.calls.length, 2)
  } finally {
    cleanup()
  }
})

test('steer: a steer still pending at restart becomes a normal queued message and its chip clears', async () => {
  const claude = new FakeClaude([[text('first')], [text('after restart')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'steer me', initiator: 'user', steering: true }, undefined, 's1')
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 's1', text: 'steer me', initiator: 'user', at: Date.now(), steer: true }]))
    ctx.loop.resume()
    const chip = ctx.tx.get('s1')!.body
    assert.ok(chip.kind === 'user_message' && !chip.steering)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1) // ran as its own turn
  } finally {
    cleanup()
  }
})

test('steer: the widget hook closes only the steered turn\'s cards, not older ones', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'x' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const card = (title: string) => ctx.tx.add(main.id, main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title, label: 'Yes' }, fallback: 'f', state: 'active' })
    const old = card('From an earlier turn')
    await new Promise((r) => setTimeout(r, 10))
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    const mine = card('This turn')
    await send(ctx, main.id, 's1', 'nope')
    const state = (id: string) => { const b = ctx.tx.get(id)!.body; return b.kind === 'widget' ? [b.state, b.note] : [] }
    assert.deepEqual(state(mine.entryId), ['done', 'Skipped. You replied in chat'])
    assert.deepEqual(state(old.entryId), ['active', undefined])
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('steer: a stale Touch ID proof cannot complete a skipped approval (404, still skipped)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const e = ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'vault_use', input: {}, status: 'running', startedAt: 0 })
    const p = ctx.approvals.gate({ t, surface: 'outbound', toolName: 'vault_use', toolUseId: 'tu', toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal: new AbortController().signal, strict: true, strength: 'touchid', verify: () => true, source: 'user' })
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    const card = pendingApprovals(ctx, agent.id)[0] as { approvalId: string; nonce: string }
    const proof = 'valid-looking-proof' // verify() accepts anything: only the skipped state can stop it
    const app = createApp(ctx, 'tok')
    const resolve = (r: string) => app.request(`/api/approvals/${card.approvalId}/resolve`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ resolution: r, proof }) })
    ctx.approvals.steer(agent.id, { id: 'm1', text: 'wait' })
    assert.equal((await resolve('allow-once')).status, 404)
    assert.equal((await resolve('deny')).status, 404)
    assert.deepEqual(await p, { ok: false, reason: NOTE('wait'), steered: true })
    const cards = bodies(ctx, agent.id).filter((b) => b.kind === 'approval')
    assert.ok(cards.length === 1 && cards[0].kind === 'approval' && cards[0].status === 'skipped')
  } finally {
    cleanup()
  }
})

/** A plugin whose tools leave a trace when (and only when) they run. */
function tracePlugin(ctx: Ctx, ran: string[]): void {
  ctx.plugins.register({
    id: 'mcp:mailer', name: 'Mailer', icon: 'mail', version: '1', description: 'sends', hot: ['send_thing', 'queue_mail'], outbound: ['send_thing', 'queue_mail'], defaultEnabled: false,
    tools: [
      { name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send thing', run: async () => (ran.push('sent'), 'sent') },
      { name: 'queue_mail', description: 'mail', properties: {}, required: [], summary: () => 'Queue mail', run: async (_i, c) => (ran.push('queued'), holdSend(c, { to: ['a@b.c'], subject: 's', body: 'b' })) },
    ],
  })
}
const webFetch = (id: string) => [
  { type: 'server_tool_use', id, name: 'web_fetch', input: { url: 'https://example.com' } },
  { type: 'web_fetch_tool_result', tool_use_id: id, content: { type: 'web_fetch_result', url: 'https://example.com', content: {} } },
] as unknown as Block[]

test('steer: tools proposed before the steer never run: no side effect, no outbox entry', async () => {
  const { claude, release } = slowClaude([[toolUse('t1', 'queue_mail', {}), toolUse('t2', 'send_thing', {})], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const ran: string[] = []
    tracePlugin(ctx, ran)
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'always-allow' } })
    await send(ctx, main.id, 'a', 'mail it')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    await send(ctx, main.id, 's1', 'hold on')
    release()
    await ctx.loop.idle(main.id)
    assert.deepEqual(ran, [])
    assert.equal(outbox(ctx).list().length, 0)
    assert.equal(bodies(ctx, main.id).filter((b) => b.kind === 'outbox').length, 0)
    assert.equal(bodies(ctx, main.id).filter((b) => b.kind === 'tool_call' && b.status === 'cancelled').length, 2)
  } finally {
    cleanup()
  }
})

test('steer: steering neither adds nor clears taint', async () => {
  // clean turn: a steer does not make the next outbound call ask
  {
    const { claude, release } = slowClaude([[toolUse('t1', 'send_thing', {})], [toolUse('t2', 'send_thing', {})], [text('ok')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const ran: string[] = []
      tracePlugin(ctx, ran)
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'always-allow' } })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
      await send(ctx, main.id, 's1', 'carry on') // t1 is skipped, t2 runs after the steer
      release()
      await ctx.loop.idle(main.id)
      assert.deepEqual(ran, ['sent'])
      assert.equal(pendingApprovals(ctx, main.id).length, 0)
      assert.ok(!ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'))
    } finally {
      cleanup()
    }
  }
  // tainted turn: a steer does not launder it; the outbound call still needs its own approval
  {
    const { claude, release } = slowClaude([[...webFetch('w1'), toolUse('t1', 'send_thing', {})], [toolUse('t2', 'send_thing', {})], [text('ok')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const ran: string[] = []
      tracePlugin(ctx, ran)
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'always-allow' } })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
      await send(ctx, main.id, 's1', 'yes do it')
      release()
      await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
      assert.deepEqual(ran, [])
      assert.ok(ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'))
      ctx.loop.interrupt(main.id)
      await ctx.loop.idle(main.id)
      assert.deepEqual(ran, [])
    } finally {
      cleanup()
    }
  }
})

type Blk = { type: string; content?: string; text?: string; is_error?: boolean }

test('steer: a long foreground box_shell hands off to a background task after the grace and the owner is answered first', async () => {
  const box = new SlowBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('on it')], [text('got the output')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    ctx.loop.detachMs = 30
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => box.commands.length === 1)
    assert.equal((await send(ctx, main.id, 's1', 'quick question')).mode, 'steered')
    await waitFor(() => claude.calls.length === 2) // box still held
    const blocks = lastUser(claude.calls[1]) as unknown as Blk[]
    assert.equal(blocks[0].type, 'tool_result')
    assert.ok(!blocks[0].is_error && /background task/.test(blocks[0].content!))
    assert.deepEqual(blocks[1], { type: 'text', text: 'quick question' })
    const task = ctx.tasks.list(main.id).find((x) => x.kind === 'shell')!
    assert.equal(task.status, 'running')
    box.release()
    await waitFor(() => ctx.tasks.list(main.id).find((x) => x.id === task.id)!.status === 'done')
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /Background shell task.*ran: ls/)
  } finally {
    cleanup()
  }
})

test('steer: tasks.cancel aborts a handed-off shell command', async () => {
  const box = new SlowBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('on it')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    ctx.loop.detachMs = 30
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => box.commands.length === 1)
    await send(ctx, main.id, 's1', 'hey')
    await waitFor(() => claude.calls.length === 2)
    const task = ctx.tasks.list(main.id).find((x) => x.kind === 'shell')!
    assert.equal(ctx.tasks.cancel(task.id), true)
    assert.equal(box.aborted, true)
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('steer: a long foreground subagent hands off the same way', async () => {
  // call order: parent, child (held), parent after the steer, parent after the result
  const { claude, release } = slowClaude([[toolUse('k1', 'task', { description: 'slow', prompt: 'work' })], [text('child result')], [text('started')], [text('thanks')]], 1)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.loop.detachMs = 30
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { subagent: 'always-allow' } })
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 2) // child call held
    await send(ctx, main.id, 's1', 'hello?')
    await waitFor(() => claude.calls.length === 3)
    const blocks = lastUser(claude.calls[2]) as unknown as Blk[]
    assert.ok(!blocks[0].is_error && /Handed off/.test(blocks[0].content!))
    assert.deepEqual(blocks[1], { type: 'text', text: 'hello?' })
    const task = ctx.tasks.list(main.id).find((x) => x.kind === 'subagent')!
    assert.equal(task.status, 'running')
    release()
    await waitFor(() => ctx.tasks.list(main.id).find((x) => x.id === task.id)!.status === 'done')
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /Background subagent task \\"slow\\" finished/)
  } finally {
    cleanup()
  }
})
