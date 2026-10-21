import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { taskTools } from '../../tools/task.js'

const bots = [{ id: 'a1', name: 'Scout', emoji: '🔭', kind: 'bot' }, { id: 'a2', name: 'Twin', emoji: '1', kind: 'bot' }, { id: 'a3', name: 'twin', emoji: '2', kind: 'bot' }] as unknown as Agent[]
const ctx = { agents: { list: () => bots, get: (id: string) => bots.find((b) => b.id === id) } } as unknown as Ctx
const task = taskTools.find((t) => t.name === 'task')!
const o = { agent: bots[0] }

test('task: target Bot by name and emoji, description as summary', async () => {
  const p = await task.present!(ctx, { description: 'Find flights', prompt: 'do it', agent: 'a1' }, o)
  assert.equal(p.summary, 'Find flights')
  assert.deepEqual([p.items![0].icon, p.items![0].primary], ['bot', '🔭 Scout'])
  const byName = await task.present!(ctx, { description: 'd', prompt: 'p', agent: 'scout' }, o)
  assert.equal(byName.items![0].primary, '🔭 Scout')
})

test('task: unknown or ambiguous target is shown raw', async () => {
  const p = await task.present!(ctx, { description: 'd', prompt: 'p', agent: 'zzz' }, o)
  assert.equal(p.items![0].primary, 'zzz')
  assert.match(p.items![0].secondary!, /Not found/)
  const q = await task.present!(ctx, { description: 'd', prompt: 'p', agent: 'twin' }, o)
  assert.match(q.items![0].secondary!, /Several/)
})

test('task: lookup failure rejects (core falls back to raw request)', async () => {
  const bad = { agents: { list: () => { throw new Error('db down') } } } as unknown as Ctx
  await assert.rejects(task.present!(bad, { description: 'd', prompt: 'p', agent: 'a1' }, o))
})
