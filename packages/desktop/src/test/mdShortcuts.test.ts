import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, enter, indent, shortcutFor, wrapOver, type Sel } from '../renderer/src/lib/mdShortcuts'

/** "ab|cd|e" notation: | marks the selection ends. */
const mk = (s: string): Sel => { const a = s.indexOf('|'), b = s.indexOf('|', a + 1); return b < 0 ? { text: s.replace('|', ''), from: a, to: a } : { text: s.replace(/\|/g, ''), from: a, to: b - 1 } }
const show = (r: Sel | null) => (r ? r.text.slice(0, r.from) + '|' + (r.to > r.from ? r.text.slice(r.from, r.to) + '|' : '') + r.text.slice(r.to) : null)

test('inline wraps: bold, italic, code, strike; each toggles off from outside or inside the selection', () => {
  assert.equal(show(apply('bold', mk('a |bc| d'))), 'a **|bc|** d')
  assert.equal(show(apply('bold', mk('a **|bc|** d'))), 'a |bc| d')
  assert.equal(show(apply('bold', mk('a |**bc**| d'))), 'a |bc| d')
  assert.equal(show(apply('italic', mk('|x|'))), '_|x|_')
  assert.equal(show(apply('italic', mk('_|x|_'))), '|x|')
  assert.equal(show(apply('code', mk('use |fn| now'))), 'use `|fn|` now')
  assert.equal(show(apply('strike', mk('|gone|'))), '~~|gone|~~')
  assert.equal(show(apply('strike', mk('~~|gone|~~'))), '|gone|')
  assert.equal(show(apply('bold', mk('ab|cd'))), 'ab**|**cd') // empty selection: markers with the caret between
})

test('link: [text](url) with url selected; a whole link gives back its text; empty selection', () => {
  assert.equal(show(apply('link', mk('see |docs| now'))), 'see [docs](|url|) now')
  assert.equal(show(apply('link', mk('|[docs](http://x)|'))), '|docs|')
  assert.equal(show(apply('link', mk('a |b'))), 'a [|](url)b')
})

test('typing a marker over a selection wraps it', () => {
  assert.equal(show(wrapOver(mk('a |b| c'), '*')), 'a *|b|* c')
  assert.equal(show(wrapOver(mk('|word|'), '`')), '`|word|`')
})

test('lists: bullet and numbered over several lines, toggle off, swap kinds, one-line caret', () => {
  assert.equal(apply('ul', mk('|a\nb|')).text, '- a\n- b')
  assert.equal(apply('ul', mk('|- a\n- b|')).text, 'a\nb')
  assert.equal(apply('ol', mk('|a\n\nb|')).text, '1. a\n\n2. b')
  assert.equal(apply('ol', mk('|1. a\n2. b|')).text, 'a\nb')
  assert.equal(apply('ol', mk('|- a\n- b|')).text, '1. a\n2. b')
  assert.equal(apply('ul', mk('|1. a\n2. b|')).text, '- a\n- b')
  assert.equal(show(apply('ul', mk('hel|lo'))), '- hel|lo')
  assert.equal(show(apply('ul', mk('|'))), '- |')
})

test('quote and headings toggle, and a heading level replaces another', () => {
  assert.equal(apply('quote', mk('|a\nb|')).text, '> a\n> b')
  assert.equal(apply('quote', mk('|> a\n> b|')).text, 'a\nb')
  assert.equal(show(apply('quote', mk('x|y'))), '> x|y')
  for (let n = 1; n <= 6; n++) assert.equal(apply(`h${n}` as never, mk('title|')).text, `${'#'.repeat(n)} title`)
  assert.equal(apply('h2', mk('## title|')).text, 'title')
  assert.equal(apply('h3', mk('## title|')).text, '### title')
  assert.equal(show(apply('h1', mk('|'))), '# |')
})

test('Tab and Shift-Tab nest and lift list items only', () => {
  assert.equal(indent(mk('- a|'), false)!.text, '  - a')
  assert.equal(indent(mk('1. a|'), false)!.text, '   1. a')
  assert.equal(indent(mk('|- a\n- b|'), false)!.text, '  - a\n  - b')
  assert.equal(indent(mk('  - a|'), true)!.text, '- a')
  assert.equal(indent(mk('- a|'), true)!.text, '- a')
  assert.equal(indent(mk('plain|'), false), null)
  assert.equal(indent(mk('- a\nplain|'), false), null) // not every line is an item
})

test('Enter continues lists, counts up numbers, resets task boxes, and ends the list on an empty item', () => {
  assert.equal(show(enter(mk('- a|'))), '- a\n- |')
  assert.equal(show(enter(mk('* a|'))), '* a\n* |')
  assert.equal(show(enter(mk('9. a|'))), '9. a\n10. |')
  assert.equal(show(enter(mk('  - a|'))), '  - a\n  - |')
  assert.equal(show(enter(mk('- [x] done|'))), '- [x] done\n- [ ] |')
  assert.equal(show(enter(mk('- ab|cd'))), '- ab\n- |cd')
  assert.equal(show(enter(mk('- a\n- |'))), '- a\n|')
  assert.equal(show(enter(mk('1. |'))), '|')
  assert.equal(enter(mk('plain|')), null)
  assert.equal(enter(mk('- |a')), null) // caret before the content: default Enter
  assert.equal(enter(mk('|- a|')), null)
})

test('shortcutFor matches by code: Shift+7, Shift+8 and Shift+. work although their `key` differs', () => {
  const k = (code: string, o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => shortcutFor({ key: '', code, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, ...o })
  assert.equal(k('KeyI'), 'italic'); assert.equal(k('KeyB'), 'bold'); assert.equal(k('KeyK'), 'link'); assert.equal(k('KeyE'), 'code')
  assert.equal(k('KeyX', { shiftKey: true }), 'strike')
  assert.equal(k('Digit7', { shiftKey: true, key: '&' }), 'ol')
  assert.equal(k('Digit8', { shiftKey: true, key: '*' }), 'ul')
  assert.equal(k('Period', { shiftKey: true, key: '>' }), 'quote')
  for (let n = 1; n <= 6; n++) assert.equal(k(`Digit${n}`), `h${n}`)
  assert.equal(k('Digit7'), null)
  assert.equal(k('Digit9'), null)
  assert.equal(k('KeyI', { metaKey: false }), null)
  assert.equal(k('KeyI', { metaKey: false, ctrlKey: true }), 'italic')
  assert.equal(k('KeyI', { altKey: true }), null)
})
