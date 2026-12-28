import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { Entry, EntryBody } from '@tabs/protocol'
import type { Block, Msg } from './claude.js'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { kvGet, kvSet } from './db.js'
import { log } from './log.js'
import { ProviderError } from './providers/wire.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { holdSend, outbox } from './plugins/google/outbox.js'
import { addMac, FakeBox, FakeClaude, holdFirstCall, makeCtx as baseCtx, text, toolUse, waitFor } from './testutil.js'
import type { Target } from './tools/types.js'

/** The clock block ends in the owner's zone, and not every zone is one word like "ET" (UTC reads "GMT+0"): pin it so CLOCK does not depend on the machine zone. */
const makeCtx: typeof baseCtx = (...args) => {
  const made = baseCtx(...args)
  made.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  return made
}
type Ctx = ReturnType<typeof makeCtx>['ctx']
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { initiator?: 'routine' | 'task' | 'user'; queue?: boolean; now?: boolean; parallel?: boolean } = {}) =>
  ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const bodies = (ctx: Ctx, id: string): EntryBody[] => ctx.tx.page(id).map((e: Entry) => e.body)
const pendingApprovals = (ctx: Ctx, id: string) => bodies(ctx, id).filter((b) => b.kind === 'approval' && b.status === 'pending')
const CLOCK = /^\[\w{3} \w{3} \d+ \d{4} \d+:\d{2} [AP]M \w+\]$/
const lastUserRaw = (req: { messages: Msg[] }) => req.messages.at(-1)!.content as Block[]
// steered messages carry a clock block; tests below compare the rest
const lastUser = (req: { messages: Msg[] }) => lastUserRaw(req).filter((b) => !(b.type === 'text' && (CLOCK.test((b as { text: string }).text) || /^The user sent a new message while you were working|^Address the message above as you continue/.test((b as { text: string }).text))))
const NOTE = (m: string) => `The owner didn't approve this. Instead they said: ${m}\n\nIf it asks a question, answer it directly in your next message before continuing.`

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
  override async exec(a: string, command: string) {
    this.commands.push(command)
    await this.gate
    return { output: `ran: ${command}\n`, exitCode: 0 }
  }
}

test('steer: owner message declines a pending card and the SAME turn continues with it', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('ok, B')]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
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
    assert.ok(bs[4].kind === 'assistant_text' && bs[4].text === 'ok, B')
    assert.ok(!bs.some((b) => 'text' in b && b.text === 'Got it. Folding that in.'))
    const steered = bs[3]
    assert.ok(steered.kind === 'user_message' && steered.text === 'do B instead' && !steered.steering) // chip gone once picked up
  } finally {
    cleanup()
  }
})

test('steer: typing "yes" never approves; the action needs its own card', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [toolUse('t2', 'host_shell', { command: 'rm x' })]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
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

test('steer: vault-strict and Touch ID approvals (of the steered session) are declined, never approved', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const child: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: `${agent.currentSessionId}:sub` }
    const e = ctx.tx.add(agent.id, child.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'vault_use', input: {}, status: 'running', startedAt: 0 })
    const p = ctx.approvals.gate({ t: child, surface: 'outbound', toolName: 'vault_use', toolUseId: 'tu', toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal: new AbortController().signal, strict: true, strength: 'touchid', verify: () => true, source: 'user' })
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm1', text: 'later' }, child.mSessionId), 1)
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
    assert.ok(lastUserRaw(claude.calls[1]).some((b) => b.type === 'text' && (CLOCK.test((b as { text: string }).text) || /^The user sent a new message while you were working|^Address the message above as you continue/.test((b as { text: string }).text)))) // the steer is stamped
    const after = ctx.tx.get('s1')!.body
    assert.ok(after.kind === 'user_message' && !after.steering)
  } finally {
    cleanup()
  }
})

test('steer: a plain message during a model step does not skip that step\'s tools: they run, and it is delivered with their results', async () => {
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
    assert.deepEqual(box.commands, ['ls']) // Claude Code does the same: the call already decided runs
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; text?: string; is_error?: boolean }[]
    assert.ok(blocks[0].type === 'tool_result' && !blocks[0].is_error)
    assert.deepEqual(blocks[1], { type: 'text', text: 'wait, no' })
  } finally {
    cleanup()
  }
})

test('steer: send now (⌘Enter) during a model step skips that step\'s tools (they have not run) and delivers the message', async () => {
  const box = new FakeBox()
  const { claude, release } = slowClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 's1', 'wait, no', { now: true })).mode, 'steered')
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
  const { claude, release } = slowClaude([[toolUse('t1', 'host_shell', { command: 'x' })], [text('ok')], [text('done')]], 1)
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    await send(ctx, main.id, 's1', 'first')
    await send(ctx, main.id, 's2', 'second') // both go in at the boundary after the card, in arrival order
    await new Promise((r) => setTimeout(r, 50))
    release()
    await ctx.loop.idle(main.id)
    const blocks = lastUser(claude.calls[1]) as unknown as { type: string; content?: string; text?: string }[]
    assert.equal(blocks[0].content, NOTE('first'))
    assert.deepEqual(blocks.slice(1), [{ type: 'text', text: 'second' }]) // 'first' was already in the note; 'second' rides in at the same boundary
    assert.equal(claude.calls.length, 2) // one turn, no extra step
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

test('steer: an owner message into a routine run preempts it (P1) and the routine runs again after (L7)', async () => {
  const claude = new FakeClaude([[text('hi')], [text('routine done')]])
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
    assert.deepEqual(claude.calls.map((c) => c.source), ['user', 'routine']) // the owner first, then the routine the owner interrupted
  } finally {
    cleanup()
  }
})

test('steer: a task wake preempted by an owner message runs again after it (L7)', async () => {
  const claude = new FakeClaude([[text('hi')], [text('worker result noted')]])
  const orig = claude.stream.bind(claude)
  let hung = 0
  claude.stream = async (req, h) => {
    if (hung++ === 0) return new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'k1', 'worker finished', { initiator: 'task' })
    await waitFor(() => hung === 1)
    await send(ctx, main.id, 'u1', 'hello')
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls.map((c) => c.source), ['user', 'task'])
  } finally {
    cleanup()
  }
})

test('steer: Stop right after a mid-turn message leaves no ghost in the persisted queue (L6)', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const claude = new FakeClaude([[text('first')], [text('second')], [text('third')]])
  const orig = claude.stream.bind(claude)
  let started = false
  claude.stream = async (req, h) => {
    if (claude.calls.length === 0) { started = true; await gate }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'do A')
    await waitFor(() => started)
    assert.equal((await send(ctx, main.id, 'b', 'also B')).mode, 'steered')
    ctx.loop.interrupt(main.id) // Stop pressed with the steer not yet read
    release()
    await ctx.loop.idle(main.id)
    assert.equal(kvGet(ctx.db, `queue:${main.id}`) || '[]', '[]') // nothing replays at the next boot
    assert.equal(claude.calls.length, 1) // the message stays in the transcript; no turn starts after Stop
    const b = ctx.tx.get('b')!.body
    assert.ok(b.kind === 'user_message' && !b.steering)
  } finally {
    cleanup()
  }
})

test('steer: Stop then a new message while the old run ignores the abort: stored at once, old run detached after the bound (L10)', async () => {
  const claude = new FakeClaude([[text('never used')], [text('hello again')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => (claude.calls.length === 0 ? (claude.calls.push(req), new Promise<never>(() => {})) : orig(req, h)) // a model call that never answers and ignores req.signal
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.loop.unwindMs = 150
    await send(ctx, main.id, 'a', 'run it')
    await waitFor(() => claude.calls.length === 1)
    ctx.loop.interrupt(main.id)
    const p = send(ctx, main.id, 'b', 'are you there?')
    assert.ok(ctx.tx.get('b')) // stored before the wait (sync part of sendPrompt)
    assert.equal((await p).mode, 'started') // the stuck run was detached, not awaited forever
    await ctx.loop.idle(main.id)
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'hello again'))
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
  } finally {
    cleanup()
  }
})

test('steer: a message wakes a tool that only waits (steerSignal) without cancelling the turn (L11)', async () => {
  let ran = 0
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_wait'], outbound: [], defaultEnabled: false,
    tools: [{
      name: 'acme_wait', description: 'waits', required: [], properties: {}, readOnly: true, summary: () => 'w',
      run: (_i: unknown, c: { steerSignal?: AbortSignal; signal: AbortSignal }) => new Promise<string>((res) => { ran++; c.steerSignal!.addEventListener('abort', () => res('interrupted by owner message')); setTimeout(() => res('timed out'), 5000) }),
    }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_wait', {})], [text('ok, switching')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    const t0 = Date.now()
    await send(ctx, main.id, 'a', 'wait for it')
    await waitFor(() => ran === 1)
    assert.equal((await send(ctx, main.id, 's1', 'never mind, do X')).mode, 'steered')
    await ctx.loop.idle(main.id)
    assert.ok(Date.now() - t0 < 3000)
    const results = lastUser(claude.calls[1]) as unknown as { type: string; content?: string }[]
    assert.match(results[0].content!, /interrupted by owner message/)
    assert.deepEqual(results[1], { type: 'text', text: 'never mind, do X' }) // the steer still rides in after the result
  } finally {
    cleanup()
  }
})

test('steer: while the turn only watches (ToolDef.watches) the Bot reads as watching, and a message ends the wait', async () => {
  let ran = 0
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_watch'], outbound: [], defaultEnabled: false,
    tools: [{
      name: 'acme_watch', description: 'watches', required: [], properties: {}, readOnly: true, summary: () => 'w', watches: () => 'Watching the build',
      run: (_i: unknown, c: { steerSignal?: AbortSignal }) => new Promise<string>((res) => { ran++; c.steerSignal!.addEventListener('abort', () => res('the owner sent a message')); setTimeout(() => res('timed out'), 5000) }),
    }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_watch', {})], [text('sure, doing X')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    const t0 = Date.now()
    await send(ctx, main.id, 'a', 'watch the build')
    await waitFor(() => ran === 1)
    await waitFor(() => ctx.agents.get(main.id)!.watching === 'Watching the build')
    assert.equal(ctx.agents.get(main.id)!.status, 'working')
    assert.equal((await send(ctx, main.id, 's1', 'meanwhile, do X')).mode, 'steered')
    await ctx.loop.idle(main.id)
    assert.ok(Date.now() - t0 < 3000)
    assert.equal(claude.calls.length, 2) // one turn: the message went into it
    const results = lastUser(claude.calls[1]) as unknown as { type: string; content?: string }[]
    assert.match(results[0].content!, /the owner sent a message/)
    assert.deepEqual(results[1], { type: 'text', text: 'meanwhile, do X' })
    assert.equal(ctx.agents.get(main.id)!.watching, undefined)
  } finally {
    cleanup()
  }
})

test('steer: a call that is not a wait keeps the Bot working (no watching line)', async () => {
  // The two calls run side by side for as long as it takes to look ten times: with two timers of the same length, a slow machine ended the busy one first.
  const seen: (string | undefined)[] = []
  let watching = false, look: () => string | undefined = () => undefined, busyOver = () => {}
  const over = new Promise<void>((res) => { busyOver = res })
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_busy', 'acme_watch'], outbound: [], defaultEnabled: false,
    tools: [
      { name: 'acme_busy', description: 'busy', required: [], properties: {}, readOnly: true, summary: () => 'b', run: async () => { for (let i = 0; i < 500 && seen.length < 10; i++) { await new Promise((r) => setTimeout(r, 20)); if (watching) seen.push(look()) } busyOver(); return 'done' } },
      { name: 'acme_watch', description: 'watches', required: [], properties: {}, readOnly: true, summary: () => 'w', watches: () => 'Watching', run: async () => { watching = true; await over; return 'settled' } },
    ],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_busy', {}), toolUse('t2', 'acme_watch', {})], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    look = () => ctx.agents.get(main.id)!.watching
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.deepEqual(seen, Array(10).fill(undefined)) // a busy call alongside: still working
  } finally {
    cleanup()
  }
})

test('steer: idempotent per messageId', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'x' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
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
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn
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
  addMac(ctx)
  try {
    const main = ctx.agents.ensureMain()
    const card = (title: string) => ctx.tx.add(main.id, main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title, label: 'Yes' }, fallback: 'f', state: 'active' })
    const old = card('From an earlier turn')
    await new Promise((r) => setTimeout(r, 10))
    await send(ctx, main.id, 'a', 'go', { queue: true }) // queue: an idle typed send would close `old` too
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
    const resolve = (r: string) => app.request(`/api/approvals/${card.approvalId}/resolve`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ resolution: r, proof, actionHash: (card as { actionHash?: string }).actionHash }) })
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
      { name: 'queue_mail', description: 'mail', properties: {}, required: [], summary: () => 'Queue mail', run: async (_i, c) => (ran.push('queued'), holdSend(c, { id: 'main', email: 'me@x.co', color: 'blue', refresh: '', connectedAt: 0 }, { to: ['a@b.c'], subject: 's', body: 'b' })) },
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

test('skip permissions: a destructive Mac call runs with no card and is audited', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm -rf x' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { skipPermissions: true })
    await send(ctx, main.id, 'a', 'do A')
    const skipped = () => ctx.audit.list({ limit: 100 }).some((e) => e.kind === 'approval_skipped' && (e.data as { reason?: string }).reason === 'skip-permissions' && (e.data as { tool?: string }).tool === 'host_shell')
    await waitFor(skipped) // the call then waits on the fake Mac, so the turn is interrupted instead of awaited
    assert.equal(bodies(ctx, main.id).filter((b) => b.kind === 'approval').length, 0)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('steer: a message from another Bot never steers; it queues behind the turn and leaves the owner\'s pending card pending', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('done A')], [text('answered the Bot')]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'do A')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    const r = await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'bm', text: 'please also do B', initiator: 'agent', from: { agentId: 'ann', name: 'Ann', hop: 1, exchangeId: 'x1' } })
    assert.equal(r.mode, 'queued')
    assert.equal(pendingApprovals(ctx, main.id).length, 1) // not skipped, not approved
    const msg = bodies(ctx, main.id).find((b) => b.kind === 'user_message' && b.text === 'please also do B')!
    assert.equal(msg.kind === 'user_message' && msg.steering, undefined)
    ctx.approvals.denyAll('done')
    await ctx.loop.idle(main.id)
    const card = bodies(ctx, main.id).find((b) => b.kind === 'approval')!
    assert.equal(card.kind === 'approval' && card.status, 'denied') // denied by the owner's action, never 'skipped' by a Bot message
  } finally { cleanup() }
})

const mkGate = (ctx: Ctx, t: Target, signal: AbortSignal = new AbortController().signal, tu = 'tu') => {
  const e = ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'tool_call', toolUseId: tu, name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
  return ctx.approvals.gate({ t, surface: 'host_shell', toolName: 'host_shell', toolUseId: tu, toolEntryId: e.entryId, input: {}, summary: 's', detail: 'd', signal })
}

test('steer: declines the main turn\'s card but not a background worker\'s; the steer text still reaches the main turn', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const main: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const worker: Target = { ...main, mSessionId: 'sub:w1' }
    const pm = mkGate(ctx, main, undefined, 'a')
    const pw = mkGate(ctx, worker, undefined, 'b')
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 2)
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm1', text: 'change course' }, main.mSessionId), 1)
    assert.deepEqual(await pm, { ok: false, reason: NOTE('change course'), steered: true })
    assert.equal(pendingApprovals(ctx, agent.id).length, 1) // the worker's card still waits
    assert.equal(ctx.approvals.wasTold('m1'), true)
    // a card the worker raises after the steer also waits
    mkGate(ctx, worker, undefined, 'c')
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 2)
    void pw
  } finally {
    cleanup()
  }
})

test('steer: with only a worker card pending the message is not marked told (main turn gets the text)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const worker: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: 'sub:w1' }
    mkGate(ctx, worker)
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    assert.equal(ctx.approvals.steer(agent.id, { id: 'm1', text: 'hey' }, agent.currentSessionId), 0)
    assert.equal(ctx.approvals.wasTold('m1'), false)
    assert.equal(pendingApprovals(ctx, agent.id).length, 1)
  } finally {
    cleanup()
  }
})

test('interrupt: stops running background workers and isolated routine runs, and ends their parked cards', async () => {
  const { claude, release } = slowClaude([[text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const other = ctx.agents.create({ name: 'Other' })
    const w = ctx.tasks.start(agent.id, 'subagent', 'work', undefined, { sessionId: agent.currentSessionId })
    const sh = ctx.tasks.start(agent.id, 'cli', 'shell', undefined, {})
    const ow = ctx.tasks.start(other.id, 'subagent', 'theirs', undefined, {})
    const worker: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: `sub:${w.task.id}` }
    const pw = mkGate(ctx, worker, w.signal)
    await waitFor(() => pendingApprovals(ctx, agent.id).length === 1)
    const routine = ctx.loop.runIsolated({ agent: ctx.agents.get(agent.id)!, text: 'go', wrapAs: 'r', why: 'r', routine: { id: 'r1', runId: 'x1' } }).catch(() => 'aborted')
    await waitFor(() => claude.calls.length === 0 && (ctx.loop as unknown as { isolated: Map<unknown, string> }).isolated.size === 1)
    assert.equal(ctx.loop.interrupt(agent.id), true)
    release()
    assert.equal(ctx.tasks.get(w.task.id)!.status, 'cancelled')
    assert.equal(ctx.tasks.get(sh.task.id)!.status, 'running') // shell jobs are not workers
    assert.equal(ctx.tasks.get(ow.task.id)!.status, 'running') // another Bot's worker
    assert.deepEqual(await pw, { ok: false, reason: 'Cancelled' })
    await routine
    assert.equal((ctx.loop as unknown as { isolated: Map<unknown, string> }).isolated.size, 0)
  } finally {
    cleanup()
  }
})

test('deleting a Bot cancels its workers', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.agents.ensureMain()
    const bot = ctx.agents.create({ name: 'Doomed' })
    const w = ctx.tasks.start(bot.id, 'subagent', 'work', undefined, {})
    const res = await createApp(ctx, 'tok').request(`/api/agents/${bot.id}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })
    assert.equal(res.status, 200)
    assert.equal(w.signal.aborted, true)
    assert.equal(ctx.tasks.get(w.task.id)!.status, 'cancelled')
  } finally {
    cleanup()
  }
})

test('Stop all on a real run parked on an approval: counted, stop-all decided, tool cancelled, no further model call', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('should never run')]])
  const { ctx, root, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    const token = ensureToken(root)
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'do A')
    await waitFor(() => pendingApprovals(ctx, main.id).length === 1)
    const res = await createApp(ctx, token).request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    assert.equal(((await res.json()) as { deniedApprovals: number }).deniedApprovals, 1)
    await ctx.loop.idle(main.id)
    const bs = bodies(ctx, main.id)
    const card = bs.find((b) => b.kind === 'approval')!
    assert.ok(card.kind === 'approval' && card.status === 'denied' && card.decidedBy === 'stop-all')
    const decided = ctx.audit.list({ limit: 200 }).filter((e) => e.kind === 'approval_decided')
    assert.equal(decided.length, 1)
    assert.equal(decided[0]!.data.decidedBy, 'stop-all')
    const tool = bs.find((b) => b.kind === 'tool_call')!
    assert.ok(tool.kind === 'tool_call' && tool.status === 'cancelled' && !/ran/.test(String(tool.output ?? '')))
    assert.equal(claude.calls.length, 1)
  } finally {
    cleanup()
  }
})

test('steer: a steer that became its own turn (the first ended in a model error) gets a normal approval card, not an auto-decline', async () => {
  const claude = new FakeClaude([[], [toolUse('g1', 'host_shell', { command: 'rm x' })], [text('done')]])
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const stream = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (claude.calls.length === 0) { await gate; claude.calls.push(req); throw new ProviderError('fake', 400, 'bad request') }
    return stream(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  const quiet = log.error
  log.error = (() => {}) as typeof log.error
  try {
    const main = ctx.agents.ensureMain()
    addMac(ctx)
    await send(ctx, main.id, 'a', 'first')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 's1', 'second')).mode, 'steered')
    release()
    await waitFor(() => claude.calls.length >= 2)
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(pendingApprovals(ctx, main.id).length, 1, JSON.stringify(bodies(ctx, main.id).filter((b) => b.kind === 'approval')))
    assert.ok(!bodies(ctx, main.id).some((b) => b.kind === 'approval' && b.status === 'skipped'))
  } finally {
    log.error = quiet
    cleanup()
  }
})

test('steer: Stop this reply during a tool round keeps the steered message queued; it runs as the next turn', async () => {
  const box = new SlowBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('answering s1')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list')
    await waitFor(() => box.commands.includes('ls'))
    assert.equal((await send(ctx, main.id, 's1', 'also check b')).mode, 'steered')
    assert.equal(ctx.loop.interrupt(main.id, 'a'), true)
    box.release()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2, 'the steered message never got its own turn')
    assert.ok(JSON.stringify(lastUserRaw(claude.calls[1])).includes('also check b'))
    assert.ok(bodies(ctx, main.id).some((b) => b.kind === 'assistant_text' && b.text === 'answering s1'))
  } finally {
    cleanup()
  }
})


test('Stop that arrives before its send reaches the server: message kept, no turn, no reply; the next message runs normally', async () => {
  const claude = new FakeClaude([[text('reply to second')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.loop.interrupt(main.id, undefined, undefined, ['first']) // Stop names the in-flight send; no run exists yet
    assert.deepEqual(await send(ctx, main.id, 'first', 'hello'), { dispatched: true, mode: 'queued' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 0)
    assert.equal(ctx.tx.get('first')?.body.kind, 'user_message')
    assert.equal(bodies(ctx, main.id).some((b) => b.kind === 'assistant_text'), false)
    // keyed to the message id: the next message is not stopped
    assert.deepEqual(await send(ctx, main.id, 'second', 'again'), { dispatched: true, mode: 'started' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
  } finally {
    cleanup()
  }
})

test('a Stop naming a send that arrives after the TTL is forgotten: the late message runs normally', async () => {
  const claude = new FakeClaude([[text('late reply')]])
  const { ctx, cleanup } = makeCtx(claude)
  const real = Date.now()
  try {
    const main = ctx.agents.ensureMain()
    ctx.loop.interrupt(main.id, undefined, undefined, ['late'])
    mock.method(Date, 'now', () => real + 61_000)
    assert.deepEqual(await send(ctx, main.id, 'late', 'hello'), { dispatched: true, mode: 'started' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
  } finally {
    mock.restoreAll()
    cleanup()
  }
})

test('routed send: its bubble is marked waiting (steering) the moment it is stored, and cleared with a delivery point once the model reads it', async () => {
  const { claude, release } = slowClaude([[text('first')], [text('second')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    void send(ctx, main.id, 'a', 'long job')
    await waitFor(() => (ctx.loop as unknown as { liveTurns(id: string): unknown[] }).liveTurns(main.id).length === 1) // the first turn is running, held at its model call
    const flag = (id: string) => { const b = ctx.tx.get(id)?.body; return b?.kind === 'user_message' ? b : undefined }
    const p = send(ctx, main.id, 'm2', 'and another thing')
    assert.equal(flag('m2')?.steering, true) // stored and marked at once: no batch wait, no triage call
    assert.equal(flag('m2')?.deliveredSeq, undefined)
    assert.equal((await p).mode, 'steered')
    release()
    await ctx.loop.idle(main.id)
    assert.equal(flag('m2')?.steering, false) // the model read it
    assert.ok(typeof flag('m2')?.deliveredSeq === 'number') // and it sits where the model met it
  } finally {
    cleanup()
  }
})

test('routed send: a turn that ends before any tool boundary reads the message right after, never marked waiting afterwards', async () => {
  const { claude, release } = slowClaude([[text('first')], [text('second')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    void send(ctx, main.id, 'a', 'long job')
    await waitFor(() => (ctx.loop as unknown as { liveTurns(id: string): unknown[] }).liveTurns(main.id).length === 1)
    const p = send(ctx, main.id, 'm2', 'next')
    const b0 = ctx.tx.get('m2')!.body
    assert.ok(b0.kind === 'user_message' && b0.steering === true)
    release() // the first turn ends with no tools
    await p
    await ctx.loop.idle(main.id)
    const b = ctx.tx.get('m2')!.body
    assert.ok(b.kind === 'user_message' && !b.steering && !b.queued)
    assert.equal(claude.calls.length, 2) // answered straight away
  } finally {
    cleanup()
  }
})

test('A03 loop-turns-05: an owner message that preempts a Bot-to-Bot turn runs the colleague\'s request again afterwards', async () => {
  const claude = new FakeClaude([[text('unused')], [text('owner answer')], [text('colleague answer')]])
  const hold = holdFirstCall(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const done: { source: string; messageId?: string }[] = []
    const core = ctx.plugins.list()[0]!
    const was = core.turnDone
    core.turnDone = (c, e) => { done.push({ source: e.source, messageId: e.messageId }); was?.(c, e) }
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'please check X', initiator: 'agent', from: { agentId: 'other', name: 'Other', hop: 1, exchangeId: 'x1', replyTo: 'me' } })
    await waitFor(() => hold.started())
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u1', text: 'hi from owner' })
    hold.release()
    await ctx.loop.idle(main.id)
    assert.ok(done.some((d) => d.source === 'agent' && d.messageId === 'm1'), `colleague turn completed after the owner's: ${JSON.stringify(done)}`)
  } finally { cleanup() }
})

test('turnDone names every message the turn read: the one that started it and what the owner typed into it', async () => {
  const claude = new FakeClaude([[text('long')], [text('both')], [text('next')]])
  const hold = holdFirstCall(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const read: (string[] | undefined)[] = []
    const core = ctx.plugins.list()[0]!
    const was = core.turnDone
    core.turnDone = (c, e) => { read.push(e.read); was?.(c, e) }
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'long job' })
    await waitFor(() => hold.started())
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'and this' })).mode, 'steered')
    hold.release()
    await ctx.loop.idle(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm3', text: 'alone' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(read, [['m1', 'm2'], undefined])
  } finally { cleanup() }
})
