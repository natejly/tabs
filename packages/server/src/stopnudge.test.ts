import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadCheckpoint, openSteps, setStopped } from './checkpoint.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const plan = (id: string, ...status: string[]) => [toolUse(id, 'todo_write', { todos: status.map((s, i) => ({ id: `s${i + 1}`, content: `step ${i + 1}`, status: s })) })]

// F3: Stop must close the plan for nudging; a run the owner stopped, then resumed or messaged, is not told "Your plan still has open steps".
test('Stop marks the plan and its card stopped; the next owner message gets only its own turn', async () => {
  let stop = () => {}
  const claude = new FakeClaude([plan('p1', 'in_progress', 'pending', 'pending'), () => { stop(); return [text('Working on step 1.')] }, [text('4.')], [text('extra')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    stop = () => void ctx.loop.interrupt(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'plan it' })
    await ctx.loop.idle(main.id)
    const sid = ctx.agents.get(main.id)!.currentSessionId
    assert.equal(loadCheckpoint(ctx.db, main.id)?.stopped, true)
    const card = ctx.tx.page(main.id, undefined, 200).find((e) => e.body.kind === 'plan')!
    assert.equal((card.body as { stopped?: boolean }).stopped, true)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'unrelated: what is 2+2?' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 3)
    assert.doesNotMatch(JSON.stringify(claude.calls[2].messages.at(-1)), /open steps/)
    assert.equal(sid, ctx.agents.get(main.id)!.currentSessionId)
  } finally { cleanup() }
})

test('a stopped checkpoint (a thread keeps its plan across messages) never lists open steps; resuming clears it', async () => {
  const claude = new FakeClaude([plan('p1', 'in_progress', 'pending'), [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'plan it' })
    await ctx.loop.idle(main.id).catch(() => {})
    const cp = loadCheckpoint(ctx.db, main.id)!
    assert.equal(openSteps(cp, cp.sessionId).length, 2)
    setStopped(ctx.db, main.id, cp.sessionId, true)
    assert.equal(openSteps(loadCheckpoint(ctx.db, main.id), cp.sessionId).length, 0)
    setStopped(ctx.db, main.id, cp.sessionId, false)
    assert.equal(openSteps(loadCheckpoint(ctx.db, main.id), cp.sessionId).length, 2)
  } finally { cleanup() }
})

const write = [toolUse('w1', 'box_write_file', { path: 'a.txt', content: 'x' })]
const nudges = (claude: FakeClaude) => claude.calls.filter((c) => /have not checked it/.test(JSON.stringify(c.messages.at(-1)))).length
const oneTurn = async (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const claude = new FakeClaude(script, () => ({ verdict: 'allow', reason: 'test' }))
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    return claude
  } finally { cleanup() }
}

test('a turn that would end on an unchecked write is asked once to check it', async () => {
  const claude = await oneTurn([write, [text('Saved.')], [text('Nothing to run for that file.')], [text('extra')]])
  assert.equal(nudges(claude), 1)
  assert.equal(claude.calls.length, 3)
})

test('no check nudge without a write, or after a check', async () => {
  assert.equal((await oneTurn([[toolUse('r1', 'box_read_file', { path: 'a.txt' })], [text('Here.')]])).calls.length, 2)
  assert.equal((await oneTurn([write, [toolUse('r1', 'box_read_file', { path: 'a.txt' })], [text('Saved and read back.')]])).calls.length, 3)
})

test('no check nudge when the owner stopped the turn', async () => {
  let stop = () => {}
  const claude = new FakeClaude([write, () => { stop(); return [text('Saved.')] }, [text('extra')]], () => ({ verdict: 'allow', reason: 'test' }))
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    stop = () => void ctx.loop.interrupt(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
  } finally { cleanup() }
})
