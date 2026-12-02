import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BLADE_COLORS, bubblePair, bubbleTone, contrast, oklab } from '@boathouse/protocol'

const hexes = [...Object.values(BLADE_COLORS), '#000000', '#ffffff', '#ffff00', '#0000ff']
for (let i = 0; i < 200; i++) hexes.push('#' + [(i * 37) % 256, (i * 91 + 13) % 256, (i * 151 + 7) % 256].map((v) => v.toString(16).padStart(2, '0')).join(''))

test('both tones give AA text and dark bg is darker', () => {
  for (const hex of hexes) {
    const [l, d] = bubblePair(hex)
    assert.ok(l && d, hex)
    for (const t of [l, d]) assert.ok(contrast(t.fg, t.bg) >= 4.5, `${hex} ${t.bg}/${t.fg}`)
    assert.ok(oklab(d.bg)![0] <= oklab(l.bg)![0] + 0.01, `${hex} dark ${d.bg} vs light ${l.bg}`)
  }
})

test('invalid hex -> null', () => {
  assert.equal(bubbleTone('teal', false), null)
  assert.deepEqual(bubblePair('#12'), [null, null])
})

test('EntryView no longer tints the owner bubble (neutral raised bubble, per the fidelity audit)', () => {
  const src = readFileSync(new URL('../renderer/src/components/entries/EntryView.tsx', import.meta.url), 'utf8')
  assert.ok(!src.includes('--ub-bg-l'))
  const a = src.slice(src.indexOf("case 'assistant_text'"))
  assert.ok(!/--ink-|--ub-/.test(a.slice(0, a.indexOf("case '", 10) > 0 ? a.indexOf("case '", 10) : undefined)))
})
