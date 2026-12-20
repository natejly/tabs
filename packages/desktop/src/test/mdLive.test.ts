import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeFence, inFence, softEnter, tabKey, withLang } from '../renderer/src/lib/mdLive'

const at = (t: string): { text: string; from: number; to: number } => { const i = t.indexOf('|'); return { text: t.replace('|', ''), from: i, to: i } }
const show = (s: { text: string; from: number }) => s.text.slice(0, s.from) + '|' + s.text.slice(s.from)

test('fence: Enter after an opening fence closes it', () => {
  assert.equal(show(closeFence(at('```ts|'))!), '```ts\n|\n```')
  assert.equal(closeFence(at('```ts\ncode\n```|')), null) // that is the closing fence
  assert.equal(closeFence(at('text|')), null)
})
test('inFence tracks open blocks', () => {
  assert.equal(inFence('```\na\nb', 6), true)
  assert.equal(inFence('```\na\n```\nb', 11), false)
})
test('softEnter: list, quote, exit, fence indent, plain', () => {
  assert.equal(show(softEnter(at('- a|'))), '- a\n- |')
  assert.equal(show(softEnter(at('1. a|'))), '1. a\n2. |')
  assert.equal(show(softEnter(at('- |'))), '|')
  assert.equal(show(softEnter(at('> a|'))), '> a\n> |')
  assert.equal(show(softEnter(at('> |'))), '|')
  assert.equal(show(softEnter(at('```\n  x|'))), '```\n  x\n  |')
  assert.equal(show(softEnter(at('a|b'))), 'a\n|b')
})
test('tabKey: nests lists, indents fences, leaves prose', () => {
  assert.equal(show(tabKey(at('- a|'), false)!), '  - a|')
  assert.equal(show(tabKey(at('```\nx|'), false)!), '```\nx  |')
  assert.equal(show(tabKey(at('```\n  x|'), true)!), '```\nx|')
  assert.equal(tabKey(at('prose|'), false), null)
})
test('withLang rewrites the info string', () => {
  assert.equal(withLang('```ts', 'python'), '```python')
  assert.equal(withLang('  ```', 'text'), '  ```')
})
