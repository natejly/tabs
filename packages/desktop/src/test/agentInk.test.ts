import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BLADE_COLORS, INK_BGS, contrast, deltaE, inkPair, oklab, readableInk } from '@boathouse/protocol'

test('every blade color gets AA ink on every light and dark surface, same hue family', () => {
  for (const hex of Object.values(BLADE_COLORS)) {
    const [l, d] = inkPair(hex)
    for (const bg of INK_BGS.light) assert.ok(contrast(l, bg) >= 4.5, `${hex} light ${l} on ${bg}`)
    for (const bg of INK_BGS.dark) assert.ok(contrast(d, bg) >= 4.5, `${hex} dark ${d} on ${bg}`)
    const h = (c: string) => { const [, a, b] = oklab(c)!; return Math.atan2(b, a) }
    for (const ink of [l, d]) assert.ok(Math.abs(Math.atan2(Math.sin(h(ink) - h(hex)), Math.cos(h(ink) - h(hex)))) < 0.35, `${hex} -> ${ink} hue`)
    assert.ok(deltaE(hex, l) > 0 || contrast(hex, '#e3d9c4') >= 4.5)
  }
})

test('contrast is WCAG and invalid hex falls back', () => {
  assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 1e-9)
  assert.equal(contrast('nope', '#ffffff'), 1)
  assert.equal(readableInk('teal', INK_BGS.light), '')
  assert.deepEqual(inkPair('#12'), ['', ''])
})

test('bot text carries the ink, user text does not', () => {
  const ev = readFileSync(new URL('../renderer/src/components/entries/EntryView.tsx', import.meta.url), 'utf8')
  assert.match(ev, /case 'assistant_text': \{[\s\S]*?--ink-l[\s\S]*?case 'thinking'/)
  assert.doesNotMatch(ev.slice(ev.indexOf("case 'user_message'"), ev.indexOf("case 'assistant_text'")), /--ink-/)
  const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.assistant\.msg > \.md[^{]*\{ color: var\(--agent-ink, var\(--text\)\)/)
})
