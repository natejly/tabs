import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { kvSet } from './db.js'
import { loadCheckpoint, failDownstream, irreversible, nextStep, resumeNote, stepsFrom, stuck, type Checkpoint } from './checkpoint.js'
test('a list with no dependsOn is a chain; the first unfinished ready step is next', () => {
  const steps = stepsFrom([
    { content: 'one', status: 'completed', result: 'did one' },
    { content: 'two', status: 'in_progress' },
    { content: 'three', status: 'pending' },
  ])
  assert.deepEqual(steps.map((s) => s.dependsOn), [[], ['s1'], ['s2']])
  assert.equal(nextStep(steps)?.id, 's2')
  const failed = failDownstream(steps, 's2', 'nope')
  assert.equal(failed[1].status, 'failed')
  assert.equal(failed[2].status, 'failed')
  assert.match(failed[2].result ?? '', /Failed: an earlier step failed/)
  assert.equal(failed[0].status, 'completed')
  assert.equal(nextStep(failed), undefined)
})

test('explicit dependsOn is a DAG: a failed step fails only what waits on it', () => {
  const steps = stepsFrom([
    { id: 'a', content: 'root', status: 'in_progress', dependsOn: [] },
    { id: 'b', content: 'other', status: 'pending', dependsOn: [] },
    { id: 'c', content: 'after a', status: 'pending', dependsOn: ['a'] },
  ])
  assert.equal(nextStep(steps)?.id, 'a')
  const failed = failDownstream(steps, 'a', 'boom')
  assert.equal(failed.find((s) => s.id === 'b')!.status, 'pending')
  assert.equal(failed.find((s) => s.id === 'c')!.status, 'failed')
  assert.equal(stuck(stepsFrom([
    { id: 'a', content: 'a', status: 'pending', dependsOn: ['b'] },
    { id: 'b', content: 'b', status: 'pending', dependsOn: ['a'] },
  ])), true)
})

test('irreversible is outbound, destructive, or declared by the tool', () => {
  assert.equal(irreversible(undefined, { command: 'echo hi' }, {}), false)
  assert.equal(irreversible(undefined, { command: 'rm -rf /tmp/x' }, {}), true)
  assert.equal(irreversible(undefined, {}, { outbound: true }), true)
  assert.equal(irreversible(undefined, {}, {}), false) // names no longer matter
  assert.equal(irreversible({ irreversible: () => true } as never, {}, {}), true)
  assert.equal(irreversible(undefined, { command: 'echo hi' }, { destructive: true }), true)
})

test('resume note names the next step and completed results', () => {
  const cp: Checkpoint = {
    sessionId: 's', source: 'user', effects: [],
    todos: stepsFrom([
      { content: 'one', status: 'completed', result: 'did one' },
      { content: 'two', status: 'pending' },
    ]),
  }
  const note = resumeNote(cp)
  assert.match(note, /Next: s2 two/)
  assert.match(note, /did one/)
  assert.match(note, /Do not repeat/)
})

test('a cancelled step satisfies its dependents (A3)', () => {
  const steps = stepsFrom([
    { content: 'a', status: 'completed' },
    { content: 'b (not needed)', status: 'cancelled' },
    { content: 'c', status: 'pending' },
    { content: 'd', status: 'pending' },
  ])
  assert.equal(nextStep(steps)?.id, 's3')
  const failed = failDownstream(steps, 's3', 'boom')
  assert.deepEqual(failed.map((s) => s.status), ['completed', 'cancelled', 'failed', 'failed'])
})

test('a turn that ends normally leaves no open plan to resume at the next boot (A4)', async () => {
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', { todos: [{ content: 'one', status: 'in_progress' }, { content: 'two', status: 'pending' }] })],
    [text('All good, here is your answer.')],
    [text('Final answer, nothing more to do.')], // after the plan nudge
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u', text: 'do a thing', initiator: 'user' })
    await ctx.loop.idle(main.id)
    assert.equal(loadCheckpoint(ctx.db, main.id), undefined)
    const interruptedOf = (ctx.loop as unknown as { interruptedOf(a: unknown): unknown }).interruptedOf.bind(ctx.loop)
    assert.equal(interruptedOf(ctx.agents.get(main.id)), undefined)
  } finally { cleanup() }
})

test('an open plan is resumed only when the turn really died (inflight marker present) (A4)', async () => {
  const claude = new FakeClaude([[toolUse('p', 'todo_write', { todos: [{ content: 'one', status: 'in_progress' }, { content: 'two', status: 'pending' }] })], [text('x')], [text('y')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await ctx.loop.idle(main.id)
    // simulate a crash mid-plan: the checkpoint is saved but the turn never finished
    const cp = { sessionId: ctx.agents.get(main.id)!.currentSessionId, source: 'user', effects: [], todos: stepsFrom([{ content: 'one', status: 'in_progress' }, { content: 'two', status: 'pending' }]) }
    kvSet(ctx.db, `plan:${main.id}`, JSON.stringify(cp))
    const interruptedOf = (ctx.loop as unknown as { interruptedOf(a: unknown): { kind: string } | undefined }).interruptedOf.bind(ctx.loop)
    assert.equal(interruptedOf(ctx.agents.get(main.id)), undefined) // no marker: the turn ended on its own
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: cp.sessionId, source: 'user' }))
    assert.equal(interruptedOf(ctx.agents.get(main.id))?.kind, 'plan')
  } finally { cleanup() }
})
