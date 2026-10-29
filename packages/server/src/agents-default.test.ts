import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from './testutil.js'

test('new Bots and the main Bot have no default emoji', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  assert.equal(ctx.agents.ensureMain().emoji, '')
  assert.equal(ctx.agents.create({ name: 'Two' }).emoji, '')
  assert.equal(ctx.agents.create({ name: 'Three', emoji: '🦊' }).emoji, '🦊')
})

test('browserAgent: Decisions and model are stored, default clears', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  assert.equal(ctx.agents.create({ name: 'M', browserAgent: 'model', browserFallbackModel: 'openai:x' }).browserAgent, 'model')
  assert.equal(ctx.agents.create({ name: 'D', browserAgent: 'default', browserFallbackModel: '' }).browserAgent, undefined)
  assert.equal(ctx.agents.create({ name: 'F', browserFallbackModel: '' }).browserFallbackModel, undefined)
  const a = ctx.agents.create({ name: 'B' })
  assert.equal(ctx.agents.update(a.id, { browserAgent: 'model' }).browserAgent, 'model')
  assert.equal(ctx.agents.update(a.id, { browserAgent: 'default' }).browserAgent, undefined)
})
