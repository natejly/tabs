import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text } from './testutil.js'

test('a deduped retry returns the mode the first send reported', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('hi')]]))
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    const first = await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'dm1', text: 'hello' })
    assert.equal(first.mode, 'started')
    const again = await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'dm1', text: 'hello' })
    assert.equal(again.mode, 'started')
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})
