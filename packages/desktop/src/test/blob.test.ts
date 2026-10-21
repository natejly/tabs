import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BLOB_STATES, BLINK_MIN, CLIPS, EXPRESSIONS, PALETTE, REST, VARIANTS, blinkAt, blobDataUrl, blobParams, framePath, mixEyes,
  mulberry32, resolveState, shuffleBag, staticFrame, staticPath, stateClips,
} from '../renderer/src/lib/blob'

const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
const frame = (seed: string) => framePath(blobParams(seed), { pose: REST, eyes: EXPRESSIONS.neutral })

test('seed -> deterministic, varied, finite paths', () => {
  assert.equal(frame('abc'), frame('abc'))
  assert.notEqual(frame('abc'), frame('abd'))
  const d = frame('abc')
  assert.ok(d.startsWith('M') && d.endsWith('Z'))
  assert.equal((d.match(/M/g) ?? []).length, 3) // body + two eyes
  assert.ok(nums(d).every(Number.isFinite))
  const variants = new Set(Array.from({ length: 60 }, (_, i) => blobParams('s' + i).variant))
  assert.equal(variants.size, VARIANTS.length)
  assert.ok((PALETTE as readonly string[]).includes(blobParams('x').color))
})

test('every variant stays inside the viewBox in every state pose', () => {
  for (let i = 0; i < 40; i++) for (const s of BLOB_STATES) {
    assert.ok(nums(staticPath('v' + i, s)).every((v) => v > -5 && v < 105), `v${i} ${s}`)
  }
})

test('expression interpolation hits both endpoints', () => {
  const a = EXPRESSIONS.neutral, b = EXPRESSIONS.happy
  assert.deepEqual(mixEyes(a, b, 0), a)
  assert.deepEqual(mixEyes(a, b, 1), b)
  const m = mixEyes(a, b, 0.5)
  assert.ok(m.tilt > a.tilt && m.tilt < b.tilt)
})

test('blink squeezes to ~0.42 and is mostly open', () => {
  const p = blobParams('blinker')
  const vals = Array.from({ length: 4000 }, (_, i) => blinkAt(p, i * 0.01))
  assert.ok(Math.min(...vals) < BLINK_MIN + 0.03)
  assert.ok(vals.filter((v) => v === 1).length > 3000)
})

test('reduced-motion static output is stable and gaze-free', () => {
  for (const s of BLOB_STATES) assert.equal(staticPath('seed', s), staticPath('seed', s))
  assert.deepEqual(staticFrame('idle').pose, CLIPS.idleB.pose(0))
  assert.equal(staticFrame('idle').gaze, undefined)
})

test('state resolution: events, blocked and drowsy', () => {
  const base = { status: 'idle' as const, statusAge: 0, eventAge: 0 }
  assert.equal(resolveState({ ...base, event: 'finished' }), 'finished')
  assert.equal(resolveState({ ...base, event: 'failed' }), 'failed')
  assert.equal(resolveState({ ...base, event: 'failed', eventAge: 8001 }), 'idle')
  assert.equal(resolveState({ ...base, status: 'waiting' }), 'waiting')
  assert.equal(resolveState({ ...base, status: 'waiting', statusAge: 60_000 }), 'blocked')
  assert.equal(resolveState({ ...base, status: 'waiting', statusAge: 130_000 }), 'drowsy')
  assert.equal(resolveState({ ...base, status: 'working' }), 'working')
})

test('clip bags: seeded, no immediate repeats, compact is simpler', () => {
  const bag = shuffleBag(stateClips('idle'), mulberry32(1))
  assert.equal(bag.length, 5)
  assert.ok(bag.every((c, i) => i === 0 || c !== bag[i - 1]))
  assert.deepEqual(shuffleBag(stateClips('idle'), mulberry32(1)), bag)
  assert.deepEqual(stateClips('idle', true), ['idleB'])
})

test('data url is a self-contained svg', () => {
  const u = blobDataUrl('abc', { bg: '#fff' })
  assert.ok(u.startsWith('data:image/svg+xml'))
  assert.ok(decodeURIComponent(u).includes('fill-rule="evenodd"'))
})
