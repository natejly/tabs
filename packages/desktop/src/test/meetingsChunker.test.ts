import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChunker, CHUNK_MS, SAMPLE_MS, type Chunk, type Rec } from '../renderer/src/lib/meetings/chunker'

function rig(over: { rms?: () => number; failStartAt?: number } = {}) {
  let t = 1000
  const recs: { running: boolean; stops: number }[] = []
  let tick: (() => void) | null = null
  const chunks: Chunk[] = []
  const errors: unknown[] = []
  const c = createChunker({
    track: 'me', startedAt: 1000, now: () => t, rms: over.rms ?? (() => 0.2),
    newRecorder: (): Rec => {
      const r = { running: false, stops: 0 }
      const n = recs.push(r)
      return {
        start() { if (n === over.failStartAt) throw new Error('boom'); r.running = true },
        async stop() { r.running = false; r.stops++; return new Blob(['x']) },
      }
    },
    onChunk: (x) => chunks.push(x), onError: (e) => errors.push(e),
    every: (fn) => { tick = fn; return () => { tick = null } },
  })
  const advance = async (ms: number) => { for (let i = 0; i < ms / SAMPLE_MS; i++) { t += SAMPLE_MS; tick?.() } await new Promise((r) => setImmediate(r)) }
  return { c, recs, chunks, errors, advance, tickRef: () => tick }
}

test('rotates every 30 s with t0 relative to meeting start and per-track seq', async () => {
  const r = rig()
  r.c.start()
  await r.advance(CHUNK_MS)
  await r.advance(CHUNK_MS)
  assert.deepEqual(r.chunks.map((c) => [c.seq, c.t0]), [[0, 0], [1, 30_000]])
  assert.equal(r.recs.length, 3)
  assert.equal(r.recs.filter((x) => x.running).length, 1)
  await r.c.stop()
})

test('stop flushes the final partial chunk and leaves nothing running', async () => {
  const r = rig()
  r.c.start()
  await r.advance(12_000)
  assert.equal(r.chunks.length, 0)
  await r.c.stop()
  assert.equal(r.chunks.length, 1)
  assert.equal(r.chunks[0]!.t0, 0)
  assert.ok(r.recs.every((x) => !x.running))
  assert.equal(r.tickRef(), null)
})

test('silent windows are not uploaded', async () => {
  let v = 0.001
  const r = rig({ rms: () => v })
  r.c.start()
  await r.advance(CHUNK_MS)
  v = 0.3
  await r.advance(CHUNK_MS)
  await r.c.stop()
  assert.deepEqual(r.chunks.map((c) => c.seq), [1])
})

test('a silent final window is dropped too', async () => {
  const r = rig({ rms: () => 0 })
  r.c.start()
  await r.advance(5000)
  await r.c.stop()
  assert.equal(r.chunks.length, 0)
})

test('stop leaves no recorder running even if the restart threw', async () => {
  const r = rig({ failStartAt: 2 })
  r.c.start()
  await r.advance(CHUNK_MS)
  assert.equal(r.errors.length, 1)
  await r.c.stop()
  assert.ok(r.recs.every((x) => !x.running))
})
