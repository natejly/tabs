import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampTreeW, dragSet, fileIcon, flattenChain, mentionText, rangeBetween, selectRow, stepRow, treeMentions } from '../renderer/src/plugins/claude-code/tab/filesTree'

const d = (path: string) => ({ name: path.split('/').pop()!, path, kind: 'dir' as const })

test('flattens single-folder runs and stops at a branch', () => {
  const nodes = { a: { path: 'a', entries: [d('a/b')], truncated: false }, 'a/b': { path: 'a/b', entries: [d('a/b/c'), d('a/b/x')], truncated: false } }
  assert.deepEqual(flattenChain(d('a'), nodes, new Set(['a', 'a/b'])), { tail: 'a/b', label: 'a/b' })
  assert.deepEqual(flattenChain(d('a'), nodes, new Set()), { tail: 'a', label: 'a' })
})
test('icons and width', () => {
  assert.equal(fileIcon({ name: 'x.ts', kind: 'file' }), 'code')
  assert.equal(fileIcon({ name: 'x.png', kind: 'file' }), 'image')
  assert.equal(clampTreeW(9999), 560)
  assert.equal(clampTreeW(1), 160)
})

const order = ['a', 'b', 'c', 'd', 'e']
test('multi-select: Cmd toggles, Shift takes the range from the anchor, Cmd+Shift adds a range, the anchor stays for Shift', () => {
  let r = selectRow(order, new Set(), null, 'b', { shift: false, toggle: true })
  assert.deepEqual([...r.sel], ['b']); assert.equal(r.anchor, 'b')
  r = selectRow(order, r.sel, r.anchor, 'd', { shift: true, toggle: false })
  assert.deepEqual([...r.sel].sort(), ['b', 'c', 'd']); assert.equal(r.anchor, 'b')
  r = selectRow(order, r.sel, r.anchor, 'a', { shift: true, toggle: false }) // the range moves with the anchor
  assert.deepEqual([...r.sel].sort(), ['a', 'b'])
  r = selectRow(order, new Set(['e']), 'e', 'a', { shift: true, toggle: true })
  assert.deepEqual([...r.sel].sort(), ['a', 'b', 'c', 'd', 'e'])
  r = selectRow(order, new Set(['b', 'c']), 'b', 'c', { shift: false, toggle: true })
  assert.deepEqual([...r.sel], ['b'])
  assert.deepEqual(rangeBetween(order, null, 'c'), ['c'])
  assert.deepEqual(rangeBetween(order, 'zzz', 'c'), ['c'])
  assert.deepEqual(rangeBetween(order, 'a', 'nope'), [])
})
test('keyboard stepping clamps at the ends; a drag carries the whole selection only from a selected row, never folders', () => {
  assert.equal(stepRow(order, 'c', 1), 'd'); assert.equal(stepRow(order, 'e', 1), 'e'); assert.equal(stepRow(order, 'a', -1), 'a')
  assert.equal(stepRow(order, null, 1), 'a'); assert.equal(stepRow([], 'a', 1), undefined)
  const file = (p: string) => p !== 'c'
  assert.deepEqual(dragSet(new Set(['a', 'b', 'c']), 'b', file), ['a', 'b'])
  assert.deepEqual(dragSet(new Set(['a', 'b']), 'e', file), ['e']) // dragging an unselected row drags just it
  assert.deepEqual(dragSet(new Set(['a']), 'a', file), ['a'])
  assert.deepEqual(dragSet(new Set(['c', 'a']), 'c', file), ['a'])
  assert.equal(mentionText(['src/a.ts', 'b c.ts']), '@src/a.ts @b c.ts')
})

test('a drop on the composer: many rows, one row, a bad payload falls back, nothing is empty', () => {
  assert.equal(treeMentions(JSON.stringify(['a.ts', 'b/c.ts']), 'a.ts'), '@a.ts @b/c.ts')
  assert.equal(treeMentions('', 'a.ts'), '@a.ts')
  assert.equal(treeMentions('not json', 'a.ts'), '@a.ts')
  assert.equal(treeMentions('[1,{"x":1}]', 'z.ts'), '@z.ts')
  assert.equal(treeMentions('', ''), '')
})
