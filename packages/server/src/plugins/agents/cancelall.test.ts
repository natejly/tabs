import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANCEL_ALL } from './cancelall.js'

test('CANCEL_ALL matches only whole-message cancel-everything commands', () => {
  for (const s of ['nvm cancel all tasks', 'cancel all', 'stop everything', 'quit all please', 'Stop all workers.', 'ok, kill everything now!', 'cancel them all', 'stop all of them', 'cancel all background tasks', 'stop all running workers', 'stop all agents'])
    assert.ok(CANCEL_ALL.test(s), s)
  for (const s of ['cancel all my meetings tomorrow', 'stop all the lights', 'cancel all subscriptions', 'stop everything you said about taxes', 'can you stop all the lights', "don't cancel all", 'cancel all tasks except the doc', 'stop all'.repeat(2), 'cancel'])
    assert.ok(!CANCEL_ALL.test(s), s)
})

import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { stopAllWorkers } from '../../tools/task.js'
import { Cast } from '../crew/testcast.js'
import { roomIdle } from '../crew/driver.js'
import { createCrew } from '../crew/store.js'

/** A live main turn (first model call parked) with one running worker; `fire` sends the owner message mid-turn. */
async function live(opts: { queue?: boolean; extra?: Record<string, unknown>; side?: boolean } = {}) {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const claude = new FakeClaude([[text('first')], [text('second')], [text('third')]])
  const orig = claude.stream.bind(claude)
  let started = false
  claude.stream = async (req, h) => { if (!started) { started = true; await gate } return orig(req, h) }
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  ctx.loop.batchMs = 20
  ctx.loop.triage = async (i) => ({ verdict: 'steer', target: i.live.at(-1)!.messageId })
  const { signal } = ctx.tasks.start(main.id, 'subagent', 'w')
  await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'a', text: 'do A' })
  await waitFor(() => started)
  const fire = (t: string, id = 'b') => ctx.loop.sendPrompt({ agentId: main.id, messageId: id, text: t, ...(opts.queue ? { queue: true } : {}), ...opts.extra })
  return { ctx, claude, main, signal, fire, release, cleanup }
}

test('cancel all mid-turn (steer): worker aborted before the model replies, notice reaches the model', async () => {
  const s = await live()
  try {
    const p = s.fire('cancel all')
    assert.equal(s.signal.aborted, true) // synchronous in sendPrompt: the live model call is still parked
    assert.equal(s.claude.calls.length, 0) // still parked before its first reply
    s.release()
    await p
    await s.ctx.loop.idle(s.main.id)
    assert.match(JSON.stringify(s.claude.calls.at(-1)!.messages), /already stopped 1/)
  } finally { s.cleanup() }
})

test('cancel all with queue:true (Alt+Enter) stops the worker and tells the next turn', async () => {
  const s = await live({ queue: true })
  try {
    const p = s.fire('cancel all')
    assert.equal(s.signal.aborted, true)
    s.release()
    await p
    await s.ctx.loop.idle(s.main.id)
    assert.match(JSON.stringify(s.claude.calls.at(-1)!.messages), /already stopped 1/)
  } finally { s.cleanup() }
})

test('cancel all while the Bot is idle stops the worker and tells the model', async () => {
  const claude = new FakeClaude([[text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const { signal } = ctx.tasks.start(main.id, 'subagent', 'w')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'c', text: 'cancel all' })
    assert.equal(signal.aborted, true)
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[0]!.messages), /already stopped 1/)
  } finally { cleanup() }
})

test('cancel all while a side turn is live still stops the worker', async () => {
  const s = await live()
  try {
    s.ctx.loop.triage = async () => ({ verdict: 'parallel' })
    const p = s.fire('cancel all')
    assert.equal(s.signal.aborted, true)
    s.release()
    await p
    await s.ctx.loop.idle(s.main.id)
  } finally { s.cleanup() }
})

test('Bot-originated, wrapped, hidden or non-matching text stops nothing', async () => {
  for (const extra of [{ from: { agentId: 'x', name: 'X' } }, { wrapAs: 'x' }, { hidden: true }]) {
    const t = await live({ extra })
    try {
      const p = t.fire('cancel all')
      assert.equal(t.signal.aborted, false, JSON.stringify(extra))
      t.release()
      await p
      await t.ctx.loop.idle(t.main.id)
    } finally { t.cleanup() }
  }
  const n = await live()
  try {
    const p = n.fire('cancel all my meetings')
    assert.equal(n.signal.aborted, false)
    n.release()
    await p
    await n.ctx.loop.idle(n.main.id)
  } finally { n.cleanup() }
})

test('crew chat: cancel all stops every member\'s workers', async () => {
  const { ctx, cleanup } = makeCtx(new Cast())
  try {
    const [a, b] = ['Ann', 'Ben'].map((name) => ctx.agents.create({ name, instructions: name }))
    const crew = createCrew(ctx, { name: 'Trip', memberIds: [a!.id, b!.id] })
    const ws = [a!.id, b!.id, crew.id].map((id) => ctx.tasks.start(id, 'subagent', 'w').signal) // the floor starts a member's workers under the crew id
    await ctx.loop.sendPrompt({ agentId: crew.id, messageId: 'k0', text: 'cancel all', initiator: 'routine' })
    assert.deepEqual(ws.map((w) => w.aborted), [false, false, false]) // not the owner
    await ctx.loop.sendPrompt({ agentId: crew.id, messageId: 'k1', text: 'cancel all' })
    assert.deepEqual(ws.map((w) => w.aborted), [true, true, true])
    ctx.loop.interruptAll()
    await roomIdle(ctx, crew.id)
  } finally { ctx.loop.interruptAll(); cleanup() }
})

test('stopAllWorkers denies a worker\'s pending approval card; turnRoute only acts on owner-typed text', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const { signal } = ctx.tasks.start(main.id, 'subagent', 'w')
    const toolEntry = ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
    const gated = ctx.approvals.gate({
      t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
      surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: toolEntry.entryId,
      input: { command: 'ls' }, summary: '$ ls', detail: 'command: ls', signal,
    })
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const route = ctx.plugins.get('agents')!.turnRoute!
    const req = (o = {}) => ({ agentId: main.id, messageId: 'm', text: 'cancel all', ...o })
    assert.equal(route(ctx, { agent: main, req: req({ hidden: true }), initiator: 'user', busy: false }), undefined)
    assert.equal(signal.aborted, false)
    assert.match(route(ctx, { agent: main, req: req(), initiator: 'user', busy: false })!.preface!, /already stopped 1/)
    assert.equal(signal.aborted, true)
    assert.equal((await gated).ok, false)
    assert.deepEqual(stopAllWorkers(ctx, main.id), [])
  } finally { cleanup() }
})
