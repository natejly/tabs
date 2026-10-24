import assert from 'node:assert/strict'
import test from 'node:test'
import { IndexQueue } from './queue.js'

test('drains, then idle resolves and onDrain fires', async () => {
  let left = 40, drained = 0
  const q = new IndexQueue({ work: async (n) => { const k = Math.min(n, left); left -= k; return k }, queued: () => left, power: () => 'full', onDrain: () => drained++ })
  q.kick(); q.kick()
  await q.idle()
  assert.equal(left, 0); assert.equal(drained, 1); assert.equal(q.state(), 'idle')
})
test('paused does no work', async () => {
  let calls = 0
  const q = new IndexQueue({ work: async () => (calls++, 1), queued: () => 1, power: () => 'paused' })
  q.kick(); await q.idle()
  assert.equal(calls, 0); assert.equal(q.state(), 'paused')
})
test('errors retry', async () => {
  let calls = 0
  const q = new IndexQueue({ work: async () => { if (++calls < 3) throw new Error('boom'); return calls === 3 ? 1 : 0 }, queued: () => 0, power: () => 'full', retryMs: 5 })
  const w = console.warn; console.warn = () => {}
  q.kick(); await q.idle(); console.warn = w
  assert.equal(calls, 4)
})

test('a note that arrives while the empty check runs is still embedded', async () => {
  let pending = 0, phase = 0
  const q = new IndexQueue({
    work: async () => { if (++phase === 1) { await Promise.resolve(); pending = 1; q.kick(); return 0 } const k = pending; pending = 0; return k },
    queued: () => pending,
    power: () => 'full',
  })
  q.kick()
  await q.idle()
  assert.equal(pending, 0)
  assert.equal(phase, 3)
})

test('a handful of notes embed under trickle without waiting out the cap', async () => {
  let left = 14
  const q = new IndexQueue({
    work: async () => { if (left > 4) { left--; return 1 } const k = left; left = 0; return k },
    queued: () => left,
    power: () => 'trickle',
  })
  q.kick()
  try {
    const result = await Promise.race([
      q.idle().then(() => 'done' as const),
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 800)),
    ])
    assert.equal(result, 'done')
    assert.equal(left, 0)
  } finally { q.stop() }
})
