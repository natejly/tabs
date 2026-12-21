import assert from 'node:assert/strict'
import { test } from 'node:test'
import { popFrontItem } from '../renderer/src/lib/popFront'

const tab = (kind: string, ref: string) => ({ id: 't1', kind, botId: 'b1', ref, title: 'T' })
const bot = { id: 'b1', name: 'Ada' }

test('popFrontItem: a web or coding tab pops out itself, anything else pops the chat', () => {
  assert.deepEqual(popFrontItem(tab('web', 'https://a.test/'), bot), { type: 'web', id: 'https://a.test/', kind: 'b1', title: 'T' })
  assert.equal(popFrontItem(tab('code', 's1'), bot)?.type, 'code')
  assert.deepEqual(popFrontItem(tab('web', 'file:abc'), bot), { type: 'chat', id: 'b1', title: 'Ada' }) // a local html page is not poppable
  assert.deepEqual(popFrontItem(tab('canvas', 'c'), bot), { type: 'chat', id: 'b1', title: 'Ada' })
  assert.equal(popFrontItem(undefined, null), null)
})
