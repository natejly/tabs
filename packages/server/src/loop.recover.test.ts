import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const lastUser = (c: FakeClaude, i: number) => JSON.stringify(c.calls[i]!.messages.at(-1))
const NUDGE = /Your last step failed/

async function run(script: ConstructorParameters<typeof FakeClaude>[0], persistence?: 'low' | 'normal' | 'high') {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  if (persistence) ctx.settings.put({ loop: { ...ctx.settings.get().loop, persistence } } as never, 'owner')
  const main = ctx.agents.ensureMain()
  await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'remember it' })
  await ctx.loop.idle(main.id)
  return { claude, ctx, main, cleanup }
}

test('recover: a turn that tries to end on a tool error is sent back once, and the retry succeeds', async () => {
  const { claude, cleanup } = await run([[toolUse('a', 'memory_note', {})], [text('That did not work.')], [toolUse('b', 'memory_note', { text: 'green' })], [text('Saved.')]])
  try {
    assert.equal(claude.calls.length, 4)
    assert.match(lastUser(claude, 2), NUDGE)
  } finally { cleanup() }
})

test('recover: the same error again after a nudge ends the run', async () => {
  const { claude, cleanup } = await run([[toolUse('a', 'memory_note', {})], [text('Failed.')], [toolUse('b', 'memory_note', {})], [text('Still failing.')]])
  try {
    assert.equal(claude.calls.length, 4) // one nudge, then it stops
    assert.doesNotMatch(lastUser(claude, 3), /Your last step failed.*Your last step failed/s)
  } finally { cleanup() }
})

test('recover: a run that ends with no error gets no nudge', async () => {
  const { claude, cleanup } = await run([[toolUse('a', 'memory_note', { text: 'x' })], [text('Saved.')]])
  try { assert.equal(claude.calls.length, 2) } finally { cleanup() }
})

test('recover: a reply that asks the owner for something is not nudged', async () => {
  const { claude, cleanup } = await run([[toolUse('a', 'memory_note', {})], [text('I could not save it. Want me to try again?')]])
  try { assert.equal(claude.calls.length, 2) } finally { cleanup() }
})

const TWO = [[toolUse('a', 'memory_note', {})], [text('Failed.')], [toolUse('b', 'todo_write', {})], [text('Failed again.')], [text('x')]]

test('recover: a different error earns another nudge; low persistence caps at one', async () => {
  const hi = await run(TWO, 'high')
  const lo = await run(TWO, 'low')
  try {
    assert.match(lastUser(hi.claude, 4), NUDGE) // second, different error: nudged again
    assert.equal(lo.claude.calls.length, 4) // cap of 1 spent
    assert.doesNotMatch(lastUser(lo.claude, 3), NUDGE)
  } finally { hi.cleanup(); lo.cleanup() }
})

test('recover: an approval the owner denied is never retried or nudged', async () => {
  const claude = new FakeClaude([[toolUse('t', 'box_shell', { command: 'rmx everything' })], [text('Not doing that.')]], () => ({ verdict: 'block', reason: 'test' }))
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'delete it' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
  } finally { cleanup() }
})

test('recover: Stop during the closing reply ends the run without a nudge', async () => {
  let stop: () => void = () => {}
  const claude = new FakeClaude([[toolUse('a', 'memory_note', {})], () => { stop(); return [text('Failed.')] }, [text('never')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    stop = () => void ctx.loop.interrupt(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'remember it' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
  } finally { cleanup() }
})
