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

import { newNudge, nudgeTick } from '../renderer/src/components/crewmate/geometry'
test('nudge: fires on enter, repeats while unseen, stops when seen', () => {
  const s = newNudge(), fires: number[] = []
  let t = 0, last = -1
  const run = (secs: number, want: boolean, mood: 'waiting' | 'error' | 'idle' = 'waiting') => { for (let i = 0; i < secs * 60; i++) { t += 1 / 60; nudgeTick(s, want, mood, 1 / 60); if (s.burstT === 0 && last !== 0) fires.push(Math.round(t * 10) / 10); last = s.burstT } }
  run(1, false); assert.equal(fires.length, 0, 'no nudge while seen')
  run(15, true)
  assert.equal(fires.length, 3, 'enter, +7s, +14s'); assert.ok(fires[1] - fires[0] > 6.9 && fires[1] - fires[0] < 7.1)
  run(0.1, true); run(3, false)
  assert.equal(s.burstT, -1, 'seen cancels the burst'); const n = fires.length
  run(20, false); assert.equal(fires.length, n, 'nothing while the chat is open')
  run(0.1, true); assert.equal(fires.length, n + 1, 'fires again on re-entering')
  run(1, true, 'idle'); assert.equal(s.on, false, 'other moods never nudge')
  const e = newNudge(); nudgeTick(e, true, 'error', 1 / 60); assert.equal(e.amp, 1); e.next = 0; nudgeTick(e, true, 'error', 1 / 60); assert.equal(e.amp, 0.5)
})

test('only waiting/error move on a nudge; reduced motion pulses scale, never rotates', () => {
  const tf = (mood: 'waiting' | 'idle' | 'error', nudge: boolean, reduced = false) => {
    const S = createSim(1, rng()); let o = ''
    for (let i = 0; i < 12; i++) o = step(S, { shape: 'circle', mood, size: 160, nudge, reduced }, 1 / 60).tf
    return o
  }
  assert.notEqual(tf('waiting', true), tf('waiting', false)); assert.notEqual(tf('error', true), tf('error', false))
  assert.equal(tf('idle', true), tf('idle', false))
  const rot = (s: string) => Number(s.match(/rotate\(([-\d.]+)\)/)![1]), sc = (s: string) => Number(s.match(/scale\(([-\d.]+) /)![1])
  assert.ok(Math.abs(rot(tf('waiting', true, true)) - rot(tf('waiting', false, true))) < 0.01)
  assert.ok(sc(tf('waiting', true, true)) < sc(tf('waiting', false, true)))
})

test('dots option: thinking dots show and are sized up at 20px; reduced motion still drops them', () => {
  const run = (o: { dots?: boolean; reduced?: boolean }) => { const S = createSim(1); let f = step(S, { shape: 'squircle', mood: 'thinking', size: 20, ...o }, 0.016); for (let i = 0; i < 90; i++) f = step(S, { shape: 'squircle', mood: 'thinking', size: 20, ...o }, 0.016); return f.dots }
  const off = run({}), on = run({ dots: true }), red = run({ dots: true, reduced: true })
  assert.ok(Math.max(off[3]!, off[7]!, off[11]!) < 0.01, 'LOD drops dots by default')
  assert.ok(Math.max(on[3]!, on[7]!, on[11]!) > 0.3, 'forced dots visible')
  assert.ok(on[2]! * 20 / 240 >= 1, 'about 2px across or more')
  assert.ok(Math.max(red[3]!, red[7]!, red[11]!) < 0.01, 'reduced motion drops them')
})

test('dots: false keeps the thinking dots off even at a size that would show them (the chat presence)', () => {
  const run = (dots?: boolean) => { const S = createSim(1); let f = step(S, { shape: 'squircle', mood: 'thinking', size: 64, dots }, 0.016); for (let i = 0; i < 90; i++) f = step(S, { shape: 'squircle', mood: 'thinking', size: 64, dots }, 0.016); return Math.max(f.dots[3]!, f.dots[7]!, f.dots[11]!) }
  assert.ok(run() > 0.3, 'shown by default at 64px')
  assert.ok(run(false) < 0.01, 'never with dots: false')
})
