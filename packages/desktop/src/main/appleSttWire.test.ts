import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSttLine, sttFrame } from './appleSttWire'

test('sttFrame: kind, little-endian length, payload', () => {
  assert.deepEqual([...sttFrame('A', new Uint8Array([1, 2, 3]))], [65, 3, 0, 0, 0, 1, 2, 3])
  assert.deepEqual([...sttFrame('C')], [67, 0, 0, 0, 0])
  assert.deepEqual([...sttFrame('M')], [77, 0, 0, 0, 0]) // main-owned mic mode
})
test('parseSttLine', () => {
  assert.deepEqual(parseSttLine('{"t":"partial","text":"hi"}'), { t: 'partial', text: 'hi' })
  assert.deepEqual(parseSttLine('{"t":"done"}'), { t: 'done' })
  assert.deepEqual(parseSttLine('{"t":"error"}'), { t: 'error', message: 'speech failed' })
  assert.equal(parseSttLine('nope'), null)
})
