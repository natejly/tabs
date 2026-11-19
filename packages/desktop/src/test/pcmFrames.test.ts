import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FrameParser } from '../main/pcmFrames'

const frame = (...b: number[]) => Buffer.concat([Buffer.from(new Uint32Array([b.length]).buffer), Buffer.from(b)])
const collect = () => { const got: number[][] = []; return { got, p: new FrameParser((f) => got.push([...f])) } }

test('splits a frame across chunks, even mid-header', () => {
  const { got, p } = collect()
  const f = frame(1, 2, 3)
  p.push(f.subarray(0, 2)); p.push(f.subarray(2, 5)); assert.equal(got.length, 0)
  p.push(f.subarray(5))
  assert.deepEqual(got, [[1, 2, 3]])
})

test('coalesced frames in one chunk, remainder kept', () => {
  const { got, p } = collect()
  const tail = frame(9, 9)
  p.push(Buffer.concat([frame(1), frame(2, 3), tail.subarray(0, 5)]))
  assert.deepEqual(got, [[1], [2, 3]])
  p.push(tail.subarray(5))
  assert.deepEqual(got, [[1], [2, 3], [9, 9]])
})

test('oversize or zero length throws and resets state', () => {
  const { got, p } = collect()
  assert.throws(() => p.push(Buffer.from(new Uint32Array([(1 << 20) + 1]).buffer)))
  assert.throws(() => p.push(Buffer.from(new Uint32Array([0]).buffer)))
  p.push(frame(7))
  assert.deepEqual(got, [[7]])
})

test('meetings: a zero or oversized length is rejected before any allocation, and the stream resets', () => {
  const got: number[] = []
  const p = new FrameParser((f) => got.push(f.length))
  assert.throws(() => p.push(Buffer.from([0xff, 0xff, 0xff, 0x7f, 1, 2])), /Bad audio frame length/)
  assert.throws(() => p.push(Buffer.from([0, 0, 0, 0])), /Bad audio frame length/)
  p.push(Buffer.from([2, 0, 0, 0, 9, 9])) // recovered
  assert.deepEqual(got, [2])
})

test('meetings: frames split at every byte boundary still parse', () => {
  const got: number[][] = []
  const p = new FrameParser((f) => got.push([...f]))
  const all = Buffer.from([2, 0, 0, 0, 1, 2, 4, 0, 0, 0, 3, 4, 5, 6])
  for (const b of all) p.push(Buffer.from([b]))
  assert.deepEqual(got, [[1, 2], [3, 4, 5, 6]])
})
