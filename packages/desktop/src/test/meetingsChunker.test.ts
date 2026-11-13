import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChunker, CHUNK_MS, SAMPLE_MS, type Chunk, type Rec } from '../renderer/src/plugins/meetings/lib/chunker'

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

// Fast mode: cut at speech then a 700 ms pause once the window is >= 4 s. rms is scripted by ms since start.
function withFast(script: (ms: number) => number, fast = true) {
  let t = 1000, tick: (() => void) | null = null
  const chunks: Chunk[] = []
  const c = createChunker({
    track: 'them', startedAt: 1000, now: () => t, rms: () => script(t - 1000), fast: () => fast,
    newRecorder: (): Rec => ({ start() {}, async stop() { return new Blob(['x']) } }),
    onChunk: (x) => chunks.push(x), every: (fn) => { tick = fn; return () => { tick = null } },
  })
  const step = async (ms: number) => { for (let i = 0; i < ms; i += SAMPLE_MS) { t += SAMPLE_MS; tick?.() } await new Promise((r) => setImmediate(r)) }
  return { c, chunks, step }
}

test('fast: cuts after speech then 700 ms of quiet once the window is >= 4 s', async () => {
  const r = withFast((ms) => (ms < 4000 ? 0.2 : 0))
  r.c.start()
  await r.step(4600)
  assert.equal(r.chunks.length, 0)
  await r.step(200)
  assert.equal(r.chunks.length, 1)
  await r.c.stop()
})

test('fast: no cut before 4 s even with silence', async () => {
  const r = withFast((ms) => (ms < 1000 ? 0.2 : 0))
  r.c.start()
  await r.step(3900)
  assert.equal(r.chunks.length, 0)
  await r.step(1000)
  assert.equal(r.chunks.length, 1)
  await r.c.stop()
})

test('fast: a window that never had speech is not cut early', async () => {
  const r = withFast(() => 0)
  r.c.start()
  await r.step(6000)
  await r.c.stop()
  assert.equal(r.chunks.length, 0)
})

test('fast: still cuts at chunkMs while speech continues', async () => {
  const r = withFast(() => 0.2)
  r.c.start()
  await r.step(CHUNK_MS + 200)
  assert.equal(r.chunks.length, 1)
  await r.c.stop()
})

test('fast off: a pause does not cut', async () => {
  const r = withFast((ms) => (ms < 2000 ? 0.2 : 0), false)
  r.c.start()
  await r.step(10_000)
  assert.equal(r.chunks.length, 0)
  await r.c.stop()
})

test('fast mode cuts at the configured pause and reports the speech end', async () => {
  let t = 1000, loud = true, tick: (() => void) | null = null
  const chunks: Chunk[] = []
  const c = createChunker({
    track: 'them', startedAt: 1000, now: () => t, rms: () => (loud ? 0.2 : 0), fast: () => true, silenceMs: () => 500,
    newRecorder: (): Rec => ({ start() {}, async stop() { return new Blob(['x']) } }),
    onChunk: (x) => chunks.push(x), every: (fn) => { tick = fn; return () => { tick = null } },
  })
  const advance = async (ms: number) => { for (let i = 0; i < ms / SAMPLE_MS; i++) { t += SAMPLE_MS; tick?.() } await new Promise((r) => setImmediate(r)) }
  c.start()
  await advance(5000)
  loud = false
  const quietAt = t + SAMPLE_MS
  await advance(400)
  assert.equal(chunks.length, 0) // 400 ms of quiet < 500
  await advance(200)
  assert.equal(chunks.length, 1)
  assert.deepEqual([chunks[0]!.fast, chunks[0]!.end], [true, quietAt])
})

test('seq0 continues the numbering after a pause, and seq reports the next number after stop', async () => {
  const r = rig()
  r.c.start()
  await r.advance(12_000)
  await r.c.stop()
  assert.equal(r.chunks[0]!.seq, 0)
  assert.equal(r.c.seq, 1)
  const chunks: Chunk[] = []
  let tick: (() => void) | null = null
  const c = createChunker({ track: 'me', startedAt: 0, now: () => 0, rms: () => 0.2, seq0: 1, newRecorder: (): Rec => ({ start() {}, stop: async () => new Blob(['x']) }), onChunk: (x) => chunks.push(x), every: (fn) => { tick = fn; return () => { tick = null } } })
  c.start()
  ;(tick as (() => void) | null)?.() // one sample: the window is not silent
  await c.stop()
  assert.equal(c.seq, 2)
  assert.equal(chunks[0]!.seq, 1)
})
