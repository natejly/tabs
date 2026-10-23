import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import memory from './index.js'

const o = { agent: {} as Agent }
const tool = (n: string) => memory.tools.find((t) => t.name === n)!

test('memory_note: what will be remembered, and for whom', async () => {
  const p = await tool('memory_note').present!({} as Ctx, { text: 'Owner likes tea', scope: 'owner' }, o)
  assert.deepEqual(p.fields, [{ label: 'Text', value: 'Owner likes tea' }, { label: 'Visible to', value: 'All your Bots (shared memory)' }])
  const q = await tool('memory_note').present!({} as Ctx, { text: 'x' }, o)
  assert.equal(q.fields![1].value, 'This Bot only')
})
