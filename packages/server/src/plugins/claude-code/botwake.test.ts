// A Bot that delegated a coding session is woken (a hidden `task` turn) once per state: finished, failed, stopped by the owner, waiting on the owner.
// Engine-agnostic: the runner's deliver / noteChange serve every engine, so the codex-cli case goes through the same path.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { sendWake, stoppedByOwner, wakeTargets } from './botwake.js'
import { tune } from './codenotify.js'
import { newRec, setup } from './fakesdk.js'
import plugin from './index.js'
import { deliver, save } from './runner.js'
import { env as clock, type Rec } from './store.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function h(name: string, fn: (x: { ctx: Ctx; agentId: string; sent: Record<string, unknown>[]; mk(over?: Partial<Rec>): Rec }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin])
    const prevMs = tune.ms, prevGap = tune.gapMs
    tune.ms = 15; tune.gapMs = 0
    setup(ctx, process.cwd())
    const agentId = ctx.agents.ensureMain().id
    const sent: Record<string, unknown>[] = []
    ctx.loop.sendPrompt = (async (r: Record<string, unknown>) => void sent.push(r)) as never
    try {
      await fn({ ctx, agentId, sent, mk: (over = {}) => { const r = newRec(agentId, process.cwd(), { title: 'Fix the test', ...over }); save(ctx, r, true); return r } })
    } finally { tune.ms = prevMs; tune.gapMs = prevGap; cleanup() }
  })
}
const RESULT = { at: 1, branch: 'fix-1', base: 'origin/main', commitsAhead: 1, filesChanged: 3, insertions: 10, deletions: 4, pushed: true, dirty: false, message: `Fixed the failing test. ${'x'.repeat(900)}`, pr: { url: 'https://github.com/o/r/pull/12', state: 'open', checks: 'passed' } } as unknown as Rec['result']

h('a finished Bot-started session wakes its Bot once, with no raw line in the chat', async ({ ctx, agentId, sent, mk }) => {
  const s = mk({ result: RESULT, state: 'idle', phase: 'ready' })
  deliver(ctx, s, 'finished its turn')
  deliver(ctx, s, 'finished and was closed; code message continues it')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.agentId, agentId)
  assert.equal(ctx.tx.page(agentId, undefined, 50, ctx.agents.get(agentId)!.currentSessionId).some((e) => e.body.kind === 'notice'), false)
})

h('only Bots that take part are woken: not one the owner removed, and not a home Bot that never joined', async ({ ctx, sent, mk }) => {
  const gone = mk({ error: 'boom', result: RESULT, bots: [] }) // the owner removed its only Bot: it can no longer see the session, so it is told nothing about it
  deliver(ctx, gone, 'failed: boom')
  const other = ctx.agents.create({ name: 'Other' }).id
  const forked = mk({ error: 'boom', result: RESULT, bots: [other] }) // a joined Bot's fork is hosted by the home Bot, which does not take part
  deliver(ctx, forked, 'failed: boom')
  assert.deepEqual(sent.map((w) => w.agentId), [other])
})

h('a failure wakes once with the summary, branch and the reason, and the worker\'s words taint the turn', async ({ ctx, agentId, sent, mk }) => {
  const s = mk({ error: 'boom', result: RESULT })
  deliver(ctx, s, 'failed: boom'); deliver(ctx, s, 'failed: boom')
  assert.equal(sent.length, 1)
  const w = sent[0]!
  assert.equal(w.agentId, agentId); assert.equal(w.initiator, 'task'); assert.equal(w.hidden, true)
  assert.ok((w.inheritSources as string[]).includes('claude-code'), 'worker words taint the turn')
  const t = String(w.text)
  assert.match(t, /^\[Coding session "Fix the test" \(Claude Code\) failed\]/)
  assert.match(t, /3 files changed/); assert.match(t, /fix-1/); assert.match(t, /Fixed the failing test\./); assert.match(t, /reason: boom/)
  assert.ok(t.split('\n').find((l) => l.startsWith('> Fixed'))!.length < 620, 'trimmed to about 600 characters')
})

h('a stop by the owner wakes once; a restart cut wakes nobody', async ({ ctx, sent, mk }) => {
  const s = mk({ state: 'stopped', phase: 'stopped' })
  stoppedByOwner(ctx, s.id); stoppedByOwner(ctx, s.id)
  assert.equal(sent.length, 1)
  assert.match(String(sent[0]!.text), / stopped\]/)
  deliver(ctx, mk(), 'was interrupted by a server restart')
  assert.equal(sent.length, 1)
})

h('a question is on its card: no Bot relay; a prompt with no card of its own wakes the Bot once, however often it is saved', async ({ ctx, sent, mk }) => {
  const q = mk({ state: 'running', live: true })
  Object.assign(q, { state: 'waiting', phase: 'needs_you', waiting: { kind: 'question', entryId: 'e1', title: 'Which branch should I base this on?' } })
  save(ctx, q, true); save(ctx, q, true)
  await sleep(80)
  assert.equal(sent.length, 0)
  const r = mk({ state: 'running', live: true })
  Object.assign(r, { state: 'waiting', phase: 'needs_you', waiting: { kind: 'approval', title: 'Trust this folder?' } })
  save(ctx, r, true); save(ctx, r, true)
  await sleep(80)
  assert.equal(sent.length, 1)
  const t = String(sent[0]!.text)
  assert.match(t, /is asking the owner to approve a step\]/); assert.match(t, /Trust this folder\?/)
  assert.match(t, /wait for the owner to reply/)
})

h('only a wake that says the session ended is marked as ended work (what `wakeNotes` go with): not an ask, nor news about its pull request', async ({ ctx, sent, mk }) => {
  deliver(ctx, mk({ result: RESULT }), 'finished its turn')
  deliver(ctx, mk({ error: 'boom' }), 'failed: boom')
  stoppedByOwner(ctx, mk({ state: 'stopped', phase: 'stopped' }).id)
  assert.deepEqual(sent.map((w) => w.reportsWork), [true, true, true])
  const r = mk({ state: 'running', live: true })
  Object.assign(r, { state: 'waiting', phase: 'needs_you', waiting: { kind: 'approval', title: 'Trust this folder?' } })
  save(ctx, r, true)
  await sleep(80)
  sendWake(ctx, r, wakeTargets(ctx, r), 'Checks failed on the pull request', 'Pull request r/12: checks failed') // as prwatch.ts sends it
  assert.deepEqual(sent.slice(3).map((w) => w.reportsWork), [undefined, undefined])
})

h('an owner-started session wakes no Bot, until it is handed to one', async ({ ctx, sent, mk }) => {
  const s = mk({ origin: 'user', bots: [], result: RESULT })
  deliver(ctx, s, 'finished its turn'); stoppedByOwner(ctx, s.id)
  assert.equal(sent.length, 0)
  const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id // the route never hands a session to its own host
  const joined = mk({ origin: 'user', bots: [other], result: RESULT, turns: 1 })
  deliver(ctx, joined, 'finished its turn')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.agentId, other)
})

h('a session the owner is typing into does not wake the Bot on a plain finish', async ({ ctx, sent, mk }) => {
  const s = mk({ result: RESULT, ownerInputAt: clock.now() })
  deliver(ctx, s, 'finished its turn')
  assert.equal(sent.length, 0)
})

h('codex takes the same path: a failure and a clean finish each wake the Bot once', async ({ ctx, sent, mk }) => {
  const s = mk({ engine: 'codex', result: RESULT, turns: 1 })
  deliver(ctx, s, 'finished its turn')
  assert.equal(sent.length, 1)
  const f = mk({ engine: 'codex', error: 'sandbox denied' })
  deliver(ctx, f, 'failed: sandbox denied')
  assert.equal(sent.length, 2)
  assert.match(String(sent[1]!.text), /\(Codex\) failed\]/)
})
