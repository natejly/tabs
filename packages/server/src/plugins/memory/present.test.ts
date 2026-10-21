import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import memory from './index.js'

const o = { agent: {} as Agent }
const tool = (n: string) => memory.tools.find((t) => t.name === n)!

test('memory_note: what will be remembered, and for whom', async () => {
  const p = await tool('memory_note').present!({} as Ctx, { text: 'Owner likes tea', shared: true }, o)
  assert.deepEqual(p.fields, [{ label: 'Text', value: 'Owner likes tea' }, { label: 'Visible to', value: 'All your Bots (shared memory)' }])
  const q = await tool('memory_note').present!({} as Ctx, { text: 'x' }, o)
  assert.equal(q.fields![1].value, 'This Bot only')
})

test('memory_forget: names the summary', async () => {
  const p = await tool('memory_forget').present!({} as Ctx, { range: '3-4' }, o)
  assert.match(p.summary!, /#3-4/)
})
