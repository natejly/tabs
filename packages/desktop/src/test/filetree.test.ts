import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTree, dropFolder, folderChoices, packDrag, unpackDrag, visible } from '../renderer/src/lib/filetree'

const f = (id: string, path: string) => ({ id, name: path.slice(path.lastIndexOf('/') + 1), path })

test('buildTree: folders first, A to Z, empty folders kept, counts include sub-folders', () => {
  const t = buildTree([f('1', 'b.md'), f('2', 'notes/z.md'), f('3', 'notes/deep/a.md'), f('4', 'A.md'), f('5', 'notes/10.md'), f('6', 'notes/2.md')], ['empty', 'notes/deep'])
  assert.deepEqual(t.map((n) => [n.type, n.name]), [['folder', 'empty'], ['folder', 'notes'], ['file', 'A.md'], ['file', 'b.md']])
  const notes = t[1]!
  assert.equal(notes.type === 'folder' && notes.count, 4)
  assert.deepEqual(notes.type === 'folder' && notes.children.map((n) => n.name), ['deep', '2.md', '10.md', 'z.md'])
})

test('buildTree: rows without a path (older ones) sit at the top by name', () => {
  const t = buildTree([{ id: '1', name: 'old.md' }])
  assert.deepEqual(t.map((n) => n.path), ['old.md'])
})

test('visible: a closed folder hides its children, depth grows with nesting', () => {
  const t = buildTree([f('1', 'a/b/c.md'), f('2', 'a/d.md')])
  assert.deepEqual(visible(t, new Set()).map((r) => r.node.path), ['a'])
  assert.deepEqual(visible(t, new Set(['a'])).map((r) => [r.node.path, r.depth]), [['a', 0], ['a/b', 1], ['a/d.md', 1]])
  assert.equal(visible(t, new Set(['a', 'a/b'])).length, 4)
})

test('drag payload: json round-trips, and a bare id still reads', () => {
  assert.deepEqual(unpackDrag(packDrag({ id: 'f1', agentId: 'b1' })), { id: 'f1', agentId: 'b1' })
  assert.deepEqual(unpackDrag(packDrag({ id: 'f2', agentId: 'c1', ownerKind: 'crew' })), { id: 'f2', agentId: 'c1', ownerKind: 'crew' })
  assert.deepEqual(unpackDrag('legacy'), { id: 'legacy', agentId: '' })
  assert.equal(unpackDrag(''), null)
  assert.equal(unpackDrag('{'), null)
})

test('folderChoices and dropFolder', () => {
  assert.deepEqual(folderChoices([f('1', 'a/b/c.md')], ['x']), ['', 'a', 'a/b', 'x'])
  assert.equal(dropFolder(undefined), '')
  assert.equal(dropFolder({ type: 'folder', path: 'a/b' }), 'a/b')
  assert.equal(dropFolder({ type: 'file', path: 'a/b/c.md' }), 'a/b')
})
