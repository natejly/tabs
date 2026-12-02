import assert from 'node:assert/strict'
import { test } from 'node:test'
import { singleFlight } from '../renderer/src/lib/singleFlight'

test('a second send while the first is in flight is dropped; the next one after it goes', async () => {
  let sent = 0, release!: () => void
  const send = singleFlight(async () => { sent++; await new Promise<void>((r) => { release = r }) })
  const a = send(), b = send(), c = send()
  release(); await Promise.all([a, b, c])
  assert.equal(sent, 1)
  const d = send(); release(); await d
  assert.equal(sent, 2)
})
test('a failed send frees the lock', async () => {
  let n = 0
  const send = singleFlight(async () => { n++; throw new Error('x') })
  await send().catch(() => {}); await send().catch(() => {})
  assert.equal(n, 2)
})
