import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLiveStt, toPcm16, type LiveSock } from './liveStt'

function sock() {
  const sent: (string | ArrayBufferLike)[] = []
  const s: LiveSock = { readyState: 1, binaryType: 'blob', send: (d) => { sent.push(d) }, close: () => {}, onopen: null, onmessage: null, onclose: null, onerror: null }
  const msg = (o: unknown) => s.onmessage!({ data: JSON.stringify(o) })
  return { s, sent, msg, json: () => sent.filter((x): x is string => typeof x === 'string').map((x) => JSON.parse(x)) }
}
const frame = (n = 1024) => new Float32Array(n).fill(0.1)

test('toPcm16 clamps', () => { assert.deepEqual([...toPcm16(new Float32Array([2, -2, 0]))], [32767, -32768, 0]) })

test('live stt: preroll then stream, commit resolves the final, deltas exposed', async () => {
  const k = sock(); const deltas: string[] = []
  const l = createLiveStt({ open: () => k.s, sampleRate: 16000, prerollMs: 128, onDelta: (t) => deltas.push(t) })
  for (let i = 0; i < 5; i++) l.push(frame()) // only ~2 frames of preroll kept
  assert.equal(k.sent.length, 0)
  k.msg({ type: 'ready' })
  assert.equal(l.up, true)
  l.start()
  assert.deepEqual(k.json()[0], { type: 'clear' })
  assert.equal(k.sent.filter((x) => typeof x !== 'string').length, 2)
  l.push(frame())
  k.msg({ type: 'delta', text: 'open ' }); k.msg({ type: 'delta', text: 'Cursor' })
  assert.equal(l.text, 'open Cursor'); assert.deepEqual(deltas, ['open ', 'open Cursor'])
  const p = l.commit()
  assert.deepEqual(k.json().at(-1), { type: 'commit' })
  k.msg({ type: 'final', text: ' open Cursor. ' })
  assert.equal(await p, 'open Cursor.')
})

test('live stt: rejects (so the caller falls back) when down, when nothing streamed, on timeout, and on an error', async () => {
  const k = sock()
  const l = createLiveStt({ open: () => k.s, sampleRate: 16000, timeoutMs: 20 })
  await assert.rejects(l.commit(), /down/)
  k.msg({ type: 'ready' })
  await assert.rejects(l.commit(), /no audio/)
  l.start(); l.push(frame(4000))
  await assert.rejects(l.commit(), /timed out/)
  l.start(); l.push(frame(4000))
  const p = l.commit()
  let failed = ''
  const k2 = sock(); const l2 = createLiveStt({ open: () => k2.s, sampleRate: 16000, onFailed: (w) => { failed = w } })
  k2.msg({ type: 'ready' }); l2.start(); l2.push(frame(4000))
  const p2 = l2.commit()
  k2.msg({ type: 'error', message: 'upstream closed' })
  await assert.rejects(p2, /upstream closed/)
  assert.equal(failed, 'upstream closed'); assert.equal(l2.up, false)
  k.msg({ type: 'turn_error', message: 'bad turn' })
  await assert.rejects(p, /bad turn/)
})

test('live stt: discard clears the streamed audio; context sends the last four lines', () => {
  const k = sock()
  const l = createLiveStt({ open: () => k.s, sampleRate: 16000 })
  k.msg({ type: 'ready' }); l.start(); l.push(frame())
  l.discard()
  assert.deepEqual(k.json().at(-1), { type: 'clear' })
  l.context(['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(k.json().at(-1), { type: 'context', turns: ['b', 'c', 'd', 'e'] })
})
