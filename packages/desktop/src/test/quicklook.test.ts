import assert from 'node:assert/strict'
import { test } from 'node:test'
import { counter, excerpt, previewMode, qlItems, qlKey, resolveIndex, stepIndex, when } from '../renderer/src/lib/quicklook'

const it = (id: string, title = `${id}.md`, open: unknown = { type: 'file', id }) => ({ id, pluginId: 'files', title, open }) as never

test('stepIndex clamps at the ends, wraps when asked, and survives an empty list', () => {
  assert.equal(stepIndex(0, -1, 5), 0)
  assert.equal(stepIndex(4, 1, 5), 4)
  assert.equal(stepIndex(2, 1, 5), 3)
  assert.equal(stepIndex(0, -1, 5, true), 4)
  assert.equal(stepIndex(4, 1, 5, true), 0)
  assert.equal(stepIndex(0, 1, 0), -1)
})
test('qlItems keeps only what opens in the viewer, in the filtered order given', () => {
  const list = [it('a'), it('g', 'x', null), it('b')]
  assert.deepEqual(qlItems(list).map((i) => i.id), ['a', 'b'])
  assert.equal(qlKey(list[0]!), 'files:a')
})
test('resolveIndex follows the file, and falls to the neighbour after a delete or a refilter', () => {
  const l = [it('a'), it('b'), it('c')]
  assert.equal(resolveIndex(l, 'files:b', 0), 1)
  assert.equal(resolveIndex([l[0]!, l[2]!], 'files:b', 1), 1) // b gone: c took its place
  assert.equal(resolveIndex([l[0]!], 'files:b', 1), 0) // last one gone: clamp
  assert.equal(resolveIndex([], 'files:b', 1), -1)
})
test('counter reads "3 of 16"', () => assert.equal(counter(2, 16), '3 of 16'))
test('previewMode picks the picture, a player, text, or the thumbnail', () => {
  assert.equal(previewMode(it('a', 'p.PNG')), 'image')
  assert.equal(previewMode(it('a', 'v.mp4')), 'video')
  assert.equal(previewMode(it('a', 's.m4a')), 'audio')
  assert.equal(previewMode(it('a', 'n.md')), 'md')
  assert.equal(previewMode(it('a', 'r.ts')), 'text')
  assert.equal(previewMode({ title: 'a.docx', open: { type: 'file', id: 'x' } as never }), 'office')
  assert.equal(previewMode({ title: 'a.xls', open: { type: 'file', id: 'x' } as never }), 'legacy')
  assert.equal(previewMode(it('a', 'b.pdf')), 'thumb')
  assert.equal(previewMode(it('a', 'App', { type: 'canvas', id: 'a' })), 'thumb')
  assert.equal(previewMode(it('a', 'Doc', { type: 'doc', id: 'a' })), 'md')
})
test('excerpt cuts at a line; when is short for today', () => {
  assert.deepEqual(excerpt('ab'), { text: 'ab', cut: false })
  const e = excerpt('line\n'.repeat(2000), 100)
  assert.ok(e.cut && e.text.length <= 100 && e.text.endsWith('line'))
  assert.equal(when(0 + 1000, 1000 + 2 * 3600000), '2h')
})
