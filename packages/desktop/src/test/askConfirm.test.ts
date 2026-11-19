import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pushConfirm, resolveConfirm } from '../renderer/src/ui'

test('askConfirm queue resolves in order', async () => {
  const a = pushConfirm({ title: 'a' })
  const b = pushConfirm({ title: 'b' })
  resolveConfirm(true); resolveConfirm(false)
  assert.deepEqual([await a, await b], [true, false])
})

test('askConfirm dedupes an identical pending request', async () => {
  const a = pushConfirm({ title: 'x', body: 'y' })
  assert.equal(await pushConfirm({ title: 'x', body: 'y' }), false)
  resolveConfirm(true)
  assert.equal(await a, true)
})
