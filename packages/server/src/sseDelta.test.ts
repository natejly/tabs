import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEntryDelta, SSE_ENTRY_DELTA, type Entry, type EntryDelta } from '@boathouse/protocol'
import { enqueueSSE, entrySender } from './events.js'

const e = (updatedSeq: number, text: string, over: Record<string, unknown> = {}, id = 'e1'): Entry =>
  ({ seq: 1, updatedSeq, entryId: id, agentId: 'a', sessionId: 's', createdAt: 1, body: { kind: 'assistant_text', streaming: true, text, ...over } }) as unknown as Entry

/** A writer whose settle is controlled, to model a slow link. */
function rig(delta: boolean, gated = false) {
  const wrote: { event: string; data: any }[] = []
  let release: (() => void) | undefined
  const send = enqueueSSE((event, data) => { wrote.push({ event, data: JSON.parse(data) }); return gated ? new Promise<void>((r) => { release = r }) : Promise.resolve() })
  return { wrote, send, entry: entrySender(send, delta), release: () => release?.() }
}
const tick = () => new Promise((r) => setTimeout(r, 5))

/** What a delta client ends up holding. */
function client(frames: { event: string; data: any }[]): Entry | undefined {
  let held: Entry | undefined
  for (const f of frames) {
    if (f.event === 'entry') held = f.data
    else if (f.event === SSE_ENTRY_DELTA) { const n = applyEntryDelta(held, f.data as EntryDelta); assert.ok(n, 'delta must apply'); held = n }
  }
  return held
}

test('opted-in connection: first frame full, appends as deltas, rewrites and flag flips full, result equals final entry', async () => {
  const r = rig(true)
  const seq = [e(1, 'He'), e(2, 'Hello'), e(3, 'Hello there'), e(4, 'Rewritten'), e(5, 'Rewritten!'), e(6, 'Rewritten!', { streaming: false })]
  for (const x of seq) { r.entry(x); await tick() }
  assert.deepEqual(r.wrote.map((w) => w.event), ['entry', SSE_ENTRY_DELTA, SSE_ENTRY_DELTA, 'entry', SSE_ENTRY_DELTA, 'entry'])
  assert.deepEqual(client(r.wrote), seq[5])
})

test('client without opt-in gets exactly the full entry frames', async () => {
  const r = rig(false)
  const seq = [e(1, 'He'), e(2, 'Hello'), e(3, 'Hello there')]
  for (const x of seq) { r.entry(x); await tick() }
  assert.deepEqual(r.wrote, seq.map((x) => ({ event: 'entry', data: x })))
})

test('backpressure: queued frames for one entry collapse to the latest, and deltas compose against what was written', async () => {
  const r = rig(true, true)
  r.entry(e(1, 'a')) // written first (writer now blocked)
  await tick()
  for (let i = 2; i <= 50; i++) r.entry(e(i, 'a'.repeat(i)))
  r.entry(e(1, 'other', {}, 'e2')) // another entry keeps its own slot
  assert.equal(r.send.pendingFrames, 3) // in flight + one per entry
  r.release(); await tick(); r.release(); await tick(); r.release(); await tick()
  assert.equal(r.wrote.length, 3)
  assert.equal(r.wrote[1].event, SSE_ENTRY_DELTA) // latest state, expressed against the frame the client really has
  assert.equal(r.wrote[1].data.base, 1)
  assert.deepEqual(client(r.wrote.filter((w) => w.event === 'entry' ? w.data.entryId === 'e1' : true)), e(50, 'a'.repeat(50)))
})

test('coalescing alone (no opt-in) sends the newest full entry and never an old one', async () => {
  const r = rig(false, true)
  r.entry(e(1, 'a')); await tick()
  r.entry(e(2, 'ab')); r.entry(e(3, 'abc'))
  r.release(); await tick(); r.release(); await tick()
  assert.deepEqual(r.wrote.map((w) => w.data.updatedSeq), [1, 3])
})

test('a replaced entry frame moves to the tail so updatedSeq never goes backwards on the wire', async () => {
  const r = rig(false, true)
  r.entry(e(1, 'x', {}, 'hold')); await tick() // occupies the writer
  r.entry(e(5, 'a', {}, 'A'))
  r.entry(e(6, 'b', {}, 'B'))
  r.entry(e(7, 'aa', {}, 'A')) // supersedes A@5
  assert.equal(r.send.pendingFrames, 3)
  for (let i = 0; i < 3; i++) { r.release(); await tick() }
  assert.deepEqual(r.wrote.map((w) => w.data.updatedSeq), [1, 6, 7])
})
