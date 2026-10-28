import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from './testutil.js'

test('new Bots and the main Bot have no default emoji', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  assert.equal(ctx.agents.ensureMain().emoji, '')
  assert.equal(ctx.agents.create({ name: 'Two' }).emoji, '')
  assert.equal(ctx.agents.create({ name: 'Three', emoji: '🦊' }).emoji, '🦊')
})
