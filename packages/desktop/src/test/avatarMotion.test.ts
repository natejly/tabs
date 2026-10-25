import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { avatarAnim, blinkTiming, pulseAmount } from '../renderer/src/lib/avatarAnim'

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
