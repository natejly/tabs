import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast } from '@boathouse/protocol'
import { glassAccent, TABS_BLUE } from '../shared/glassAccent'

test('graphite, multicolour and junk fall back to Tabs blue', () => {
  for (const x of [null, '#8e8e93', 'nope', '']) assert.equal(glassAccent(x).fill, TABS_BLUE)
  assert.ok(contrast('#ffffff', TABS_BLUE) >= 4.5)
})

test('every accent is darkened until white text passes 4.5:1', () => {
  assert.notEqual(glassAccent('#0091ff').fill, '#0091ff')
  const hex = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0')
  for (let h = 0; h < 360; h += 10) for (const s of [0.5, 0.75, 1]) {
    const f = (n: number) => { const k = (n + h / 30) % 12; return 0.55 - s * 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)) }
    const src = '#' + [f(0), f(8), f(4)].map(hex).join('')
    assert.ok(contrast('#ffffff', glassAccent(src).fill) >= 4.5, src)
  }
})
