import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { backoffMs, ingest, parseFrames, runEventStream } from '../renderer/src/plugins/claude-code/tab/liveEvents'

const ev = (seq: number) => ({ kind: 'note', text: `n${seq}`, seq, at: 0 }) as CodeEvent

test('ingest drops duplicates, takes the contiguous run, and flags a gap', () => {
  assert.deepEqual(ingest(2, [ev(1), ev(2), ev(3), ev(4)]).take.map((e) => e.seq), [3, 4])
  const g = ingest(2, [ev(3), ev(5), ev(6)])
  assert.deepEqual(g.take.map((e) => e.seq), [3])
  assert.equal(g.after, 3)
  assert.equal(g.gap, true)
  assert.equal(ingest(4, [ev(3), ev(4)]).gap, false)
})

test('a GET page overlapping stream frames merges without dupes', () => {
  let after = 0
  const seen: number[] = []
  for (const batch of [[ev(1), ev(2)], [ev(2), ev(3)], [ev(1), ev(2), ev(3), ev(4)]]) {
    const r = ingest(after, batch)
    after = r.after
    seen.push(...r.take.map((e) => e.seq))
  }
  assert.deepEqual(seen, [1, 2, 3, 4])
})

test('parseFrames splits named frames and keeps the partial tail', () => {
  const p = parseFrames('event: ev\ndata: {"a":1}\n\nevent: snapshot\ndata: {"seq":9}\n\nevent: ping\ndata: {')
  assert.deepEqual(p.frames, [{ event: 'ev', data: '{"a":1}' }, { event: 'snapshot', data: '{"seq":9}' }])
  assert.equal(p.rest, 'event: ping\ndata: {')
})

test('backoff doubles from 1s and caps at 30s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(backoffMs), [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
})

test('runEventStream reconnects with the current cursor after a drop', async () => {
  const opens: number[] = []
  let cursor = 0
  const enc = new TextEncoder()
  const body = (s: string) => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(s)); c.close() } }))
  let stop = () => {}
  const got: number[] = []
  await new Promise<void>((done) => {
    stop = runEventStream({
      open: async (a) => { opens.push(a); if (opens.length === 1) return body(`event: ev\ndata: ${JSON.stringify(ev(1))}\n\n`); if (opens.length === 2) return body(`event: ev\ndata: ${JSON.stringify(ev(2))}\n\n`); done(); return new Promise(() => {}) },
      getAfter: () => cursor,
      onEvents: (b) => { const r = ingest(cursor, b); cursor = r.after; got.push(...r.take.map((e) => e.seq)) },
      onSnapshot: () => {}, onUp: () => {}, sleep: async () => {},
    })
  })
  stop()
  assert.deepEqual(opens, [0, 1, 2])
  assert.deepEqual(got, [1, 2])
})

test('a GET page is taken across rows the server no longer has: a long session opens at its oldest kept row', () => {
  const first = ingest(0, [ev(1201), ev(1202), ev(1204)], true) // the server keeps the newest 5,000 and skips a corrupt row
  assert.deepEqual(first.take.map((e) => e.seq), [1201, 1202, 1204])
  assert.equal(first.after, 1204); assert.equal(first.gap, false)
  assert.deepEqual(ingest(1202, [ev(1201), ev(1202), ev(1204)], true).take.map((e) => e.seq), [1204], 'rows the stream already delivered are still dropped')
  assert.equal(ingest(0, [ev(1201)]).gap, true, 'a stream frame past the cursor still waits for a catch-up')
})
