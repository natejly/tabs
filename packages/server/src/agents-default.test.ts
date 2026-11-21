import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvSet } from './db.js'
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

test('per-Bot agentBox: create/update persist, null or empty clears to the global box', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  assert.equal(ctx.agents.create({ name: 'N' }).agentBox, undefined)
  const a = ctx.agents.create({ name: 'A', agentBox: 'box1' })
  assert.equal(ctx.agents.get(a.id)!.agentBox, 'box1')
  assert.equal(ctx.agents.update(a.id, { agentBox: 'box2' }).agentBox, 'box2')
  assert.equal(ctx.agents.update(a.id, { name: 'A2' }).agentBox, 'box2')
  assert.equal(ctx.agents.update(a.id, { agentBox: null }).agentBox, undefined)
  assert.equal(ctx.agents.update(a.id, { agentBox: 'box3' }).agentBox, 'box3')
  assert.equal(ctx.agents.update(a.id, { agentBox: '' }).agentBox, undefined)
})

test('P11: a Bot from before autoMode existed gets Auto once; an explicit Normal survives New chat and reboot', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  const old = ctx.agents.create({ name: 'Old', autoMode: false })
  ctx.agents.update(old.id, { autoMode: false })
  const legacy = ctx.agents.create({ name: 'Legacy' })
  ;(ctx.agents as any).coll.put({ ...legacy, autoMode: undefined }) // stored before the flag existed
  kvSet(ctx.db, 'migrated:autoMode', '') // makeCtx already ran boot-time work
  ctx.agents.migrateAutoMode()
  assert.equal(ctx.agents.get(legacy.id)!.autoMode, true)
  assert.equal(ctx.agents.get(old.id)!.autoMode, false)
  ctx.agents.fresh(old.id)
  assert.equal(ctx.agents.get(old.id)!.autoMode, false)
  ctx.agents.fresh(legacy.id)
  assert.equal(ctx.agents.get(legacy.id)!.autoMode, true)
})

test('setAnswering: add keeps order, remove, empty -> undefined, no-op publishes nothing; resetStatuses clears leftovers', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'S' })
  let n = 0
  ctx.hub.subscribe((ch) => { if (ch === 'agent') n++ })
  ctx.agents.setAnswering(a.id, 'm1', true); ctx.agents.setAnswering(a.id, 'm2', true)
  assert.deepEqual(ctx.agents.get(a.id)!.answering, ['m1', 'm2'])
  ctx.agents.setAnswering(a.id, 'm1', true); ctx.agents.setAnswering(a.id, 'zz', false)
  assert.equal(n, 2)
  ctx.agents.setAnswering(a.id, 'm1', false)
  assert.deepEqual(ctx.agents.get(a.id)!.answering, ['m2'])
  ctx.agents.resetStatuses()
  assert.equal(ctx.agents.get(a.id)!.answering, undefined)
  ctx.agents.setAnswering('nope', 'm', true) // unknown Bot: nothing
})
