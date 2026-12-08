import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SSE_ENTRY_DELTA, diffEntry, type Entry } from '@boathouse/protocol'
import { buildEventsUrl, createEntryDeltaDecoder } from '../renderer/src/lib/sse'
import { createStreamController, type ES, type StreamDeps } from '../renderer/src/lib/sseController'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const ent = (updatedSeq: number, text: string): Entry => ({ seq: 1, updatedSeq, entryId: 'e1', agentId: 'a', sessionId: 's', createdAt: 1, body: { kind: 'assistant_text', streaming: true, text } }) as Entry

class FakeES implements ES {
  static all: FakeES[] = []
  readyState = 0
  onopen: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  handlers = new Map<string, (e: unknown) => void>()
  constructor(public url: string) { FakeES.all.push(this) }
  addEventListener(t: string, f: (e: any) => void) { this.handlers.set(t, f) }
  close() { this.readyState = 2 }
  emit(t: string, data: string) { this.handlers.get(t)?.({ data }) }
}

async function mk() {
  FakeES.all = []
  const frames: string[] = []
  let resyncs = 0
  const d: StreamDeps = {
    getConnection: async () => ({ url: 'http://s', token: 't' }),
    fetch: (async () => new Response(JSON.stringify({ ticket: 'tk' }), { status: 200 })) as unknown as typeof fetch,
    newEventSource: (u) => new FakeES(u),
    buildUrl: (c, t) => buildEventsUrl(c, t, { delta: true }),
    channels: ['entry'], pingEvent: 'ping', resyncEvent: 'resync', deltaEvent: SSE_ENTRY_DELTA,
    onFrame: (_c, data) => frames.push(data), onOpen: () => {}, onResync: () => { resyncs++ }, onConnected: () => {},
    stallMs: 5000, ticketMs: 1000, connectMs: 5000, authBackoffMs: 10_000, rand: () => 0.5,
  }
  const c = createStreamController(d)
  c.start(); await wait(10)
  return { c, frames, resyncs: () => resyncs, es: FakeES.all[0] }
}

test('buildEventsUrl opts in only when asked', () => {
  assert.ok(buildEventsUrl({ url: 'http://h' }, 't', { delta: true }).includes('enc=delta'))
  assert.equal(buildEventsUrl({ url: 'http://h' }, 't'), 'http://h/events?ticket=t')
})

test('deltas are rebuilt into the exact full entry frames before onFrame', async () => {
  const { c, frames, es } = await mk()
  const a = ent(1, 'Hel'), b = ent(2, 'Hello'), x = ent(3, 'Hello world')
  es.emit('entry', JSON.stringify(a))
  es.emit(SSE_ENTRY_DELTA, JSON.stringify(diffEntry(a, b)))
  es.emit(SSE_ENTRY_DELTA, JSON.stringify(diffEntry(b, x)))
  assert.deepEqual(frames.map((f) => JSON.parse(f)), [a, b, x])
  c.stop()
})

test('a delta with a base we do not hold is dropped, resyncs, and the next connection starts clean', async () => {
  const { c, frames, resyncs, es } = await mk()
  const a = ent(1, 'Hel'), b = ent(2, 'Hello'), x = ent(3, 'Hello world')
  es.emit('entry', JSON.stringify(a))
  es.emit(SSE_ENTRY_DELTA, JSON.stringify(diffEntry(b, x))) // base 2, we hold 1
  assert.equal(frames.length, 1, 'nothing rendered from the bad delta')
  assert.equal(resyncs(), 1)
  await wait(1300) // backoff, then a new attempt with empty state
  const es2 = FakeES.all[1]
  assert.ok(es2, 'reconnected')
  es2.emit(SSE_ENTRY_DELTA, JSON.stringify(diffEntry(a, b))) // first sight on the new connection: nothing held
  assert.equal(frames.length, 1)
  c.stop()
})
