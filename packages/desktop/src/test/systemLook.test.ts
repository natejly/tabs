import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cssColor, MULTICOLOR_BLUE, readSystemColors, systemAccentFrom } from '../shared/systemLook'

test('getColor values become CSS colours, alpha kept, opaque alpha dropped', () => {
  assert.equal(cssColor('#FFFFFFD8'), '#ffffffd8')
  assert.equal(cssColor('#1E1E1EFF'), '#1e1e1e')
  assert.equal(cssColor('#007AFF'), '#007aff')
  assert.equal(cssColor(''), null)
  assert.equal(cssColor(undefined), null)
})

test('a name that throws is left out, the rest come through (fake getColor)', () => {
  const fake: Record<string, string> = { label: '#000000D8', separator: '#0000001A', link: '#0068DA' }
  const got = readSystemColors((n) => { if (n === 'link') throw new Error('unknown'); const v = fake[n]; if (v === undefined) return ''; return v })
  assert.deepEqual(got, { label: '#000000d8', separator: '#0000001a' })
})

test('accent: multicolor and blue are #007aff, graphite is grey, a chosen colour is its own', () => {
  assert.equal(systemAccentFrom('', '007AFFFF').accent, MULTICOLOR_BLUE)
  assert.equal(systemAccentFrom(undefined, '123456FF').accent, MULTICOLOR_BLUE, 'multicolor ignores what getAccentColor says')
  assert.equal(systemAccentFrom('4', '007AFFFF').accent, MULTICOLOR_BLUE)
  const g = systemAccentFrom('-1', '989898FF')
  assert.deepEqual([g.accent, g.graphite, g.multicolor], ['#989898', true, false])
  const red = systemAccentFrom('0', 'E0383EFF')
  assert.deepEqual([red.accent, red.graphite, red.fg], ['#e0383e', false, '#ffffff'])
})

test('text on the accent: white, ink on yellow', () => {
  assert.equal(systemAccentFrom('2', 'FFC726FF').fg, '#1d1d1f')
  assert.equal(systemAccentFrom('1', 'F7821BFF').fg, '#ffffff', 'orange keeps white like AppKit')
  assert.equal(systemAccentFrom('', '007AFFFF').fg, '#ffffff')
})
