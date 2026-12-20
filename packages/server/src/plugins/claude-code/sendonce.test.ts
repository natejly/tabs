import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forgetSends, sendOnce } from './sendonce.js'

test('a retry with the same id gets the first answer and sends nothing twice', async () => {
  forgetSends()
  let n = 0
  const go = async () => ({ queued: ++n })
  const [a, b] = await Promise.all([sendOnce('s1', 'id-aaaaaaaa', go), sendOnce('s1', 'id-aaaaaaaa', go)]) // in flight
  assert.deepEqual([a, b, n], [{ queued: 1 }, { queued: 1 }, 1])
  assert.deepEqual(await sendOnce('s1', 'id-aaaaaaaa', go), { queued: 1 }) // after it was accepted
  assert.equal(n, 1)
  assert.deepEqual(await sendOnce('s2', 'id-aaaaaaaa', go), { queued: 2 }) // another session, same id: its own send
  assert.deepEqual(await sendOnce('s1', undefined, go), { queued: 3 }) // no id: always sends
})
test('a refused send is forgotten so Retry really retries; old ids expire', async () => {
  forgetSends()
  let fail = true, n = 0
  const go = async () => { n++; if (fail) throw new Error('no'); return n }
  await assert.rejects(sendOnce('s', 'id-bbbbbbbb', go))
  fail = false
  assert.equal(await sendOnce('s', 'id-bbbbbbbb', go), 2)
  let t = 0
  assert.equal(await sendOnce('s', 'id-cccccccc', go, () => t), 3)
  t = 11 * 60_000
  assert.equal(await sendOnce('s', 'id-cccccccc', go, () => t), 4)
})
