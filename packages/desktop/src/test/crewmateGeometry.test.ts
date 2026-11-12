import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_MOOD, MATE_SHAPE_IDS, MOOD_IDS, MOODS, createSim, eyeBounds, eyePath, getTables, gazeFrom, gazeWeight, lastEyePoints, lodFor, seedFromId, step, targetFps, buildRadii } from '../renderer/src/components/crewmate/geometry'

const finite = (s: string) => assert.ok(!/NaN|Infinity|undefined/.test(s) && s.length > 10, s.slice(0, 80))
const rng = () => { let x = 7; return () => ((x = (x * 16807) % 2147483647) / 2147483647) }

test('every shape x mood x variant x size gives finite paths for many frames', () => {
  for (const shape of MATE_SHAPE_IDS) for (const mood of MOOD_IDS) for (const size of [16, 48, 160]) for (const outline of [false, true]) {
    const S = createSim(3, rng())
    for (let f = 0; f < 120; f++) {
      const o = step(S, { shape, mood, size, outline, gx: 0.5, gy: -0.5, gw: f > 40 ? 1 : 0 }, 1 / 30)
      finite(o.bodyD); finite(o.eyeL); finite(o.eyeR); finite(o.tf); finite(o.exTf)
      for (const n of [...o.dots, ...o.zs, ...o.sparks, o.exO, o.tintOp]) assert.ok(Number.isFinite(n))
    }
  }
})

test('morph converges to the target shape and then stops changing the body', () => {
  const S = createSim(1, rng())
  step(S, { shape: 'circle', mood: 'idle', size: 160 }, 0.016)
  for (let i = 0; i < 300; i++) step(S, { shape: 'triangle', mood: 'idle', size: 160 }, 1 / 60)
  const T = getTables(72, 32), tgt = buildRadii(T, 'triangle', 0)
  for (let i = 0; i < 72; i++) assert.ok(Math.abs(S.cur![i] - tgt[i]) < 0.1)
  let changed = 0
  for (let i = 0; i < 60; i++) if (step(S, { shape: 'triangle', mood: 'idle', size: 16 }, 1 / 15).bodyChanged) changed++
  assert.ok(changed <= 2, `tiny idle body redrew ${changed} times`) // the first call resamples after the detail tier change
})

test('low frame rates stay stable (substepped springs)', () => {
  const S = createSim(2, rng())
  for (let i = 0; i < 200; i++) { const o = step(S, { shape: 'hex', mood: i % 40 < 20 ? 'surprised' : 'sad', size: 20, gx: 1, gy: 1, gw: 1 }, 0.1); finite(o.eyeL) }
  for (const v of S.spx) assert.ok(Math.abs(v) < 1e3)
})

test('eyes with extreme gaze stay inside the body', () => {
  for (const shape of MATE_SHAPE_IDS) for (const mood of MOOD_IDS) for (const [gx, gy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const S = createSim(1, rng())
    for (let f = 0; f < 90; f++) step(S, { shape, mood, size: 160, gx, gy, gw: 1 }, 1 / 60)
    const T = getTables(72, 32)
    const R = buildRadii(T, shape, 0)
    const off = { circle: 0, squircle: 0, pebble: 2, triangle: 20, drop: 18, flower: 0, hex: 0, blob: 0 }[shape]
    for (const side of ['eyeL', 'eyeR'] as const) {
      const nums = S.out[side].match(/-?\d+(\.\d+)?/g)!.map(Number)
      const xs: number[] = [], ys: number[] = []
      for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i]); ys.push(nums[i + 1]) }
      // anchor points only (every 3rd number pair starts at M, then C triples end at index 4,5): endpoints are the last pair of each triple
      for (let i = 0; i < xs.length; i += 3) {
        const x = xs[i], y = ys[i] - off
        const ang = Math.atan2(y, x), idx = Math.round(((ang + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 72) % 72
        assert.ok(Math.hypot(x, y) < R[idx] * 1.02, `${shape}/${mood} eye point outside body`)
      }
    }
  }
})

test('mood table: every app mood maps to an engine mood with a recipe; all engine moods are reachable', () => {
  const app = ['idle', 'listening', 'thinking', 'speaking', 'working', 'error', 'celebrating', 'surprised', 'sad', 'sleeping', 'approval']
  for (const m of app) assert.ok(MOODS[APP_MOOD[m]], m)
  assert.equal(APP_MOOD.listening, 'thinking'); assert.equal(APP_MOOD.approval, 'waiting'); assert.equal(APP_MOOD.sleeping, 'sleepy'); assert.equal(APP_MOOD.celebrating, 'done')
  for (const m of MOOD_IDS) assert.ok(MOODS[m])
})

test('gaze saturates, is zero at the centre, fades to nothing after 2.4s', () => {
  assert.deepEqual(gazeFrom(0, 0, 48), { x: 0, y: 0 })
  const g = gazeFrom(1e5, 0, 48); assert.ok(g.x > 0.99 && g.x <= 1 && g.y === 0)
  assert.equal(gazeWeight(0), 1); assert.equal(gazeWeight(2.5), 0)
})

test('lod and fps tiers', () => {
  assert.deepEqual([16, 24, 25, 64, 65, 160].map(lodFor), [0, 0, 1, 1, 2, 2])
  assert.equal(targetFps(20, 'working', true), 15); assert.equal(targetFps(48, 'working', false), 30); assert.equal(targetFps(160, 'working', false), 60)
  assert.equal(targetFps(48, 'idle', false), 20); assert.equal(targetFps(48, 'idle', true), 30)
})

test('eyePath emits a closed finite path; heart and arc recipes differ from the default', () => {
  const T = getTables(72, 32)
  const a = eyePath(T, 0, 0, 16, 34, 1, 0, 0, 0, 0, 0, 1), b = eyePath(T, 0, 0, 30, 9, 1, 0, 0, 0, 1, 0, 1), c = eyePath(T, 0, 0, 36, 33, 1, 0, 0, 0, 0, 1, 1)
  assert.notEqual(a, b); assert.notEqual(a, c); finite(a)
  const bb = eyeBounds(lastEyePoints(32)); assert.ok(bb.maxX > 10)
  assert.equal(seedFromId('x'), seedFromId('x'))
})
