import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layoutChord, narrowView } from '../renderer/src/lib/layoutKeys'

const ev = (key: string, o: Partial<{ code: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean; target: EventTarget | null }> = {}) => ({
  key, code: o.code ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key), metaKey: o.meta ?? true, ctrlKey: o.ctrl ?? false, altKey: o.alt ?? false, shiftKey: o.shift ?? false, target: o.target ?? null,
})
const inEditor = { closest: (s: string) => (s.includes('.cm-editor') ? {} : null) } as unknown as EventTarget

test('⌘U, ⌘I and ⌘O pick Chat only, Split and Full; ⌘⌥1/2/3 the same', () => {
  assert.equal(layoutChord(ev('u'), true, false), 'hidden')
  assert.equal(layoutChord(ev('i'), true, false), 'split')
  assert.equal(layoutChord(ev('o'), true, false), 'full')
  assert.equal(layoutChord(ev('¡', { code: 'Digit1', alt: true }), true, false), 'hidden')
  assert.equal(layoutChord(ev('™', { code: 'Digit2', alt: true }), true, false), 'split')
  assert.equal(layoutChord(ev('£', { code: 'Digit3', alt: true }), true, false), 'full')
  assert.equal(layoutChord(ev('u', { meta: false, ctrl: true }), false, false), 'hidden', 'Ctrl off the Mac')
})

test('the chord takes no window width: the same press picks the same layout whatever the size', () => {
  // layoutChord has no width input by design; the narrow mapping is narrowView, which keeps the layout and only adds the chat drawer.
  assert.equal(layoutChord.length, 3)
  for (const l of ['hidden', 'split', 'full'] as const) assert.equal(narrowView(l).layout, l)
})

test('a narrow window shows each pick: Split brings the chat over the Stage, the others do not', () => {
  assert.deepEqual(narrowView('split'), { layout: 'split', chatOver: true })
  assert.deepEqual(narrowView('hidden'), { layout: 'hidden', chatOver: false })
  assert.deepEqual(narrowView('full'), { layout: 'full', chatOver: false })
})

test('stands down for a modal, Shift, the wrong modifier, and ⌘U/⌘I in an editor (⌘O still works there)', () => {
  assert.equal(layoutChord(ev('i'), true, true), null)
  assert.equal(layoutChord(ev('i', { shift: true }), true, false), null, '⌘⇧I is Details')
  assert.equal(layoutChord(ev('i', { ctrl: true }), true, false), null, '⌘ with Ctrl is not the chord')
  assert.equal(layoutChord(ev('i', { meta: false, ctrl: true }), true, false), null, 'Ctrl alone on the Mac')
  assert.equal(layoutChord(ev('u', { target: inEditor }), true, false), null)
  assert.equal(layoutChord(ev('i', { target: inEditor }), true, false), null)
  assert.equal(layoutChord(ev('o', { target: inEditor }), true, false), 'full')
  assert.equal(layoutChord(ev('k'), true, false), null)
})

test('the typed letter wins over the key place (Dvorak), the place stands in for a non-Latin layout', () => {
  assert.equal(layoutChord(ev('i', { code: 'KeyC' }), true, false), 'split')
  assert.equal(layoutChord(ev('ш', { code: 'KeyI' }), true, false), 'split')
})
