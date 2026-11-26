// A Bot that delegated a coding session is woken (a hidden `task` turn) once per state: finished, failed, stopped by the owner, waiting on the owner.
// Engine-agnostic: the runner's deliver / noteChange serve every engine, so the codex-cli case goes through the same path.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { stoppedByOwner } from './botwake.js'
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

h('a finished Bot-started session wakes the Bot once with the summary, files, branch and PR', async ({ ctx, agentId, sent, mk }) => {
  const s = mk({ result: RESULT, state: 'idle', phase: 'ready' })
  deliver(ctx, s, 'finished its turn')
  deliver(ctx, s, 'finished and was closed; code message continues it') // second report of the same end: no second wake
  assert.equal(sent.length, 1)
  const w = sent[0]!
  assert.equal(w.agentId, agentId); assert.equal(w.initiator, 'task'); assert.equal(w.hidden, true)
  assert.ok((w.inheritSources as string[]).includes('claude-code'), 'worker words taint the turn')
  const t = String(w.text)
  assert.match(t, /^\[Coding session "Fix the test" \(Claude Code\) finished\]/)
  assert.match(t, /3 files changed/); assert.match(t, /fix-1/); assert.match(t, /pull\/12/); assert.match(t, /Fixed the failing test\./)
  assert.ok(t.split('\n').find((l) => l.startsWith('> Fixed'))!.length < 620, 'trimmed to about 600 characters')
  assert.match(t, /tell the owner in plain words/i)
})

h('a failure wakes once with the reason', async ({ ctx, sent, mk }) => {
  const s = mk({ error: 'boom', result: RESULT })
  deliver(ctx, s, 'failed: boom'); deliver(ctx, s, 'failed: boom')
  assert.equal(sent.length, 1)
  assert.match(String(sent[0]!.text), /failed\]\n[\s\S]*reason: boom/)
})

h('a stop by the owner wakes once; a restart cut wakes nobody', async ({ ctx, sent, mk }) => {
  const s = mk({ state: 'stopped', phase: 'stopped' })
  stoppedByOwner(ctx, s.id); stoppedByOwner(ctx, s.id)
  assert.equal(sent.length, 1)
  assert.match(String(sent[0]!.text), / stopped\]/)
  deliver(ctx, mk(), 'was interrupted by a server restart')
  assert.equal(sent.length, 1)
})

h('waiting on the owner wakes once with the question, however often it is saved', async ({ ctx, sent, mk }) => {
  const r = mk({ state: 'running', live: true })
  Object.assign(r, { state: 'waiting', phase: 'needs_you', waiting: { kind: 'question', entryId: 'e1', title: 'Which branch should I base this on?' } })
  save(ctx, r, true); save(ctx, r, true)
  await sleep(80)
  assert.equal(sent.length, 1)
  const t = String(sent[0]!.text)
  assert.match(t, /is asking the owner a question\]/); assert.match(t, /Which branch should I base this on\?/)
  assert.match(t, /wait for the owner to reply/)
})

h('an owner-started session wakes no Bot, until it is handed to one', async ({ ctx, agentId, sent, mk }) => {
  const s = mk({ origin: 'user', bots: [], result: RESULT })
  deliver(ctx, s, 'finished its turn'); stoppedByOwner(ctx, s.id)
  assert.equal(sent.length, 0)
  const joined = mk({ origin: 'user', bots: [agentId], result: RESULT, turns: 1 })
  deliver(ctx, joined, 'finished its turn')
  assert.equal(sent.length, 1)
})

h('a session the owner is typing into does not wake the Bot on a plain finish', async ({ ctx, sent, mk }) => {
  const s = mk({ result: RESULT, ownerInputAt: clock.now() })
  deliver(ctx, s, 'finished its turn')
  assert.equal(sent.length, 0)
})

h('codex takes the same path: finish and a failure each wake the Bot once', async ({ ctx, sent, mk }) => {
  const s = mk({ engine: 'codex', result: RESULT, turns: 1 })
  deliver(ctx, s, 'finished its turn')
  assert.match(String(sent[0]!.text), /\(Codex\) finished\]/)
  const f = mk({ engine: 'codex', error: 'sandbox denied' })
  deliver(ctx, f, 'failed: sandbox denied')
  assert.equal(sent.length, 2)
  assert.match(String(sent[1]!.text), /\(Codex\) failed\]/)
})
