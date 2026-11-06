import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { ORBIT, avatarAnim, blinkTiming, isOrbitDrag, orbitDrag, orbitEnabled, orbitLook, orbitSettled, orbitStep, pulseAmount, type Orbit } from '../renderer/src/lib/avatarAnim'

test('avatarAnim: each state maps to its motion', () => {
  assert.equal(avatarAnim('idle'), 'blink')
  assert.equal(avatarAnim('thinking'), 'bob')
  assert.equal(avatarAnim('working'), 'row')
  assert.equal(avatarAnim('waiting'), 'hop')
  assert.equal(avatarAnim('idle', { talking: true }), 'talk')
  assert.equal(avatarAnim('working', { talking: true }), 'talk')
})

test('avatarAnim: reduced motion shows no motion in any state', () => {
  for (const s of ['idle', 'thinking', 'working', 'waiting'] as const) {
    assert.equal(avatarAnim(s, { reduced: true }), 'none')
    assert.equal(avatarAnim(s, { reduced: true, talking: true }), 'none')
  }
})

test('blinkTiming: 3-6s period with a phase inside the period', () => {
  assert.deepEqual(blinkTiming(0, 0), { period: '3.00s', delay: '0.00s' })
  assert.deepEqual(blinkTiming(1, 1), { period: '6.00s', delay: '-6.00s' })
  const t = blinkTiming(0.5, 0.5)
  assert.equal(t.period, '4.50s')
  assert.equal(t.delay, '-2.25s')
})

test('pulseAmount: clamps playback RMS to 0..1', () => {
  assert.equal(pulseAmount(0), 0)
  assert.equal(pulseAmount(-1), 0)
  assert.equal(pulseAmount(1), 1)
  assert.ok(pulseAmount(0.05) > 0 && pulseAmount(0.05) < 1)
})

test('styles: every motion is CSS-driven and reduced motion stills icons', () => {
  const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
  for (const k of ['pb-blink', 'pb-bob', 'pb-talk', 'pb-row']) assert.match(css, new RegExp(`@keyframes ${k}\\b`))
  assert.match(css, /\.pb\[data-anim="talk"\]/)
  assert.match(css, /\.bhm\[data-anim="blink"\] \.bhm-eyes/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.pb \*, \.pb::before, \.bhm \* \{ animation: none !important; scale: none !important; \}/)
})

test('idle CPU: blurred windows pause animations, reduced motion stops idle avatar loops, old transcript rows skip rendering', () => {
  const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
  assert.match(css, /html\.blurred \*[^{]*\{ animation-play-state: paused !important/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.pb \.eyes[^}]*\.rower\.st-idle \.boat[^}]*animation: none/)
  assert.match(css, /\.entry-row \{ content-visibility: auto; contain-intrinsic-size: auto 120px/)
  const app = readFileSync(new URL('../renderer/src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /classList\.toggle\('blurred'/)
  assert.match(readFileSync(new URL('../renderer/src/components/Chat.tsx', import.meta.url), 'utf8'), /i < items\.length - 3 \? 'entry-row'/)
})

const REST: Orbit = { pitch: 0, yaw: 0, vp: 0, vy: 0 }
const sim = (from: Orbit, target: { pitch: number; yaw: number }, secs: number, hz: number, k: number = ORBIT.release.k, c: number = ORBIT.release.c) => {
  let s = from, peak = 0
  for (let i = 0; i < secs * hz; i++) { s = orbitStep(s, target, 1 / hz, k, c); peak = Math.max(peak, Math.abs(s.yaw)) }
  return { s, peak }
}

test('orbitLook: right and up look right and up, small and clamped', () => {
  assert.deepEqual(orbitLook(0, 0), { yaw: 0, pitch: -0 })
  assert.equal(orbitLook(1, 0).yaw, ORBIT.lookYaw)
  assert.equal(orbitLook(0, -1).pitch, ORBIT.lookPitch)
  assert.equal(orbitLook(0, 1).pitch, -ORBIT.lookPitch)
  assert.equal(orbitLook(9, -9).yaw, ORBIT.lookYaw)
  assert.equal(orbitLook(-9, 9).yaw, -ORBIT.lookYaw)
  assert.equal(orbitLook(0, -9).pitch, ORBIT.lookPitch)
})

test('orbitDrag: pointer right/up looks right/up at 0.6 deg/px, clamped including from a non-zero start', () => {
  assert.deepEqual(orbitDrag({ pitch: 0, yaw: 0 }, 10, 0), { yaw: 6, pitch: 0 })
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, 0, -10).pitch, 6)
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, 0, 10).pitch, -6)
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, 9999, 0).yaw, ORBIT.maxYaw)
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, -9999, 0).yaw, -ORBIT.maxYaw)
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, 0, -9999).pitch, ORBIT.maxPitch)
  assert.equal(orbitDrag({ pitch: 0, yaw: 0 }, 0, 9999).pitch, -ORBIT.maxPitch)
  const near = { pitch: ORBIT.maxPitch - 1, yaw: ORBIT.maxYaw - 1 }
  assert.deepEqual(orbitDrag(near, 100, -100), { yaw: ORBIT.maxYaw, pitch: ORBIT.maxPitch })
  assert.equal(orbitDrag(near, -10, 0).yaw, ORBIT.maxYaw - 1 - 6)
})

test('isOrbitDrag: exactly the slop is a click, past it is a drag', () => {
  assert.equal(isOrbitDrag(0, 0), false)
  assert.equal(isOrbitDrag(4, 0), false)
  assert.equal(isOrbitDrag(0, -4), false)
  assert.equal(isOrbitDrag(2, 2), false)
  assert.equal(isOrbitDrag(4.01, 0), true)
  assert.equal(isOrbitDrag(3, 2.9), true)
})

test('orbitStep: converges from a far pose within 2s at 60Hz, overshoots a little, stays bounded', () => {
  const { s, peak } = sim({ pitch: 0, yaw: -ORBIT.maxYaw, vp: 0, vy: 0 }, { pitch: 0, yaw: 0 }, 2, 60)
  assert.ok(orbitSettled(s, { pitch: 0, yaw: 0 }), JSON.stringify(s))
  assert.ok(peak <= ORBIT.maxYaw + 1e-9)
  // a flick: velocity in, the spring swings past the rest and comes back
  let f: Orbit = { ...REST, vy: 300 }, over = 0
  for (let i = 0; i < 120; i++) { f = orbitStep(f, { pitch: 0, yaw: 0 }, 1 / 60, ORBIT.release.k, ORBIT.release.c); over = Math.max(over, f.yaw) }
  assert.ok(over > 1 && over < ORBIT.maxYaw * 2, String(over))
  assert.ok(orbitSettled(f, { pitch: 0, yaw: 0 }))
})

test('orbitStep: stable at 120Hz, with huge dt (clamped), and with the stiff drag spring', () => {
  for (const hz of [120, 60, 20]) {
    const { s } = sim({ pitch: 20, yaw: 50, vp: 0, vy: 0 }, REST, 3, hz)
    assert.ok(orbitSettled(s, REST), `${hz}Hz ${JSON.stringify(s)}`)
  }
  const huge = orbitStep({ pitch: 20, yaw: 50, vp: 0, vy: 0 }, REST, 1e6, ORBIT.release.k, ORBIT.release.c)
  const capped = orbitStep({ pitch: 20, yaw: 50, vp: 0, vy: 0 }, REST, 0.05, ORBIT.release.k, ORBIT.release.c)
  assert.deepEqual(huge, capped)
  const d = sim({ pitch: 0, yaw: 0, vp: 0, vy: 0 }, { pitch: 0, yaw: 30 }, 1, 60, ORBIT.drag.k, ORBIT.drag.c)
  assert.ok(Math.abs(d.s.yaw - 30) < 0.5 && d.peak < 31, JSON.stringify(d))
  const bad = orbitStep(REST, { pitch: 5, yaw: 5 }, 1 / 60, ORBIT.drag.k, ORBIT.drag.c)
  assert.ok(Number.isFinite(bad.yaw) && Number.isFinite(bad.vy))
  assert.deepEqual(orbitStep(REST, REST, -1, 1, 1), REST) // negative dt is no step
})

test('orbitSettled: needs both position and velocity near the target on both axes', () => {
  const t = { pitch: 3, yaw: -2 }
  assert.equal(orbitSettled({ pitch: 3, yaw: -2, vp: 0, vy: 0 }, t), true)
  assert.equal(orbitSettled({ pitch: 3.04, yaw: -2.04, vp: 0.4, vy: -0.4 }, t), true)
  assert.equal(orbitSettled({ pitch: 3.06, yaw: -2, vp: 0, vy: 0 }, t), false)
  assert.equal(orbitSettled({ pitch: 3, yaw: -2.06, vp: 0, vy: 0 }, t), false)
  assert.equal(orbitSettled({ pitch: 3, yaw: -2, vp: 0.6, vy: 0 }, t), false)
  assert.equal(orbitSettled({ pitch: 3, yaw: -2, vp: 0, vy: -0.6 }, t), false)
})

test('orbitEnabled: reduce-motion gate', () => {
  assert.equal(orbitEnabled(false), true)
  assert.equal(orbitEnabled(true), false)
})

test('avatar css: .ava-orbit keeps preserve-3d; reduced motion disables the orbit hit target; drag holds the passive pose', () => {
  const css = readFileSync(new URL('../renderer/src/plugins/avatar/avatar.css', import.meta.url), 'utf8')
  assert.match(css, /\.ava-orbit \{[^}]*transform-style: preserve-3d/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^\n]*\.ava\[data-orbit\] \{ pointer-events: none/)
  assert.match(css, /\.ava\[data-drag\] :is\(\.ava-persp, \.ava-body, \.ava-shadow\) \{ animation-play-state: paused !important/)
  assert.doesNotMatch(css, /will-change/)
})
