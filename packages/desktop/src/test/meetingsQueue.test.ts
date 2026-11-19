import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backoffMs, createUploadQueue, MAX_ATTEMPTS } from '../renderer/src/plugins/meetings/lib/uploadQueue'

test('retries with growing backoff, then succeeds', async () => {
  let fails = 2
  const waits: number[] = []
  const sent: number[] = []
  const q = createUploadQueue<number>({ send: async (n) => { if (fails-- > 0) throw new Error('net'); sent.push(n) }, wait: async (ms) => { waits.push(ms) } })
  q.push(1)
  await q.flush()
  assert.deepEqual(sent, [1])
  assert.deepEqual(waits, [backoffMs(0), backoffMs(1)])
  assert.ok(backoffMs(1) > backoffMs(0))
  assert.equal(q.lost, false)
})

test('caps at 20, drops the oldest and flags lost audio', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  const sent: number[] = []
  const q = createUploadQueue<number>({ send: async (n) => { await gate; sent.push(n) }, wait: async () => {} })
  for (let i = 0; i < 25; i++) q.push(i) // 0 is in flight, 1..24 wait: cap 20 drops 1..4
  assert.equal(q.pending, 20)
  assert.equal(q.lost, true)
  release()
  await q.flush()
  assert.deepEqual(sent, [0, ...Array.from({ length: 20 }, (_, i) => i + 5)])
})

test('gives up on a chunk after max attempts and moves on', async () => {
  const sent: number[] = []
  let calls = 0
  const q = createUploadQueue<number>({ send: async (n) => { if (n === 1) { calls++; throw new Error('x') } sent.push(n) }, wait: async () => {} })
  q.push(1); q.push(2)
  await q.flush()
  assert.equal(calls, MAX_ATTEMPTS)
  assert.deepEqual(sent, [2])
  assert.equal(q.lost, true)
})
