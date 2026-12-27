import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LibraryItem } from '@boathouse/protocol'
import { crumbs, kindLabel, listEntries } from '../renderer/src/lib/libraryView'
import { cropRect, inkBox } from '../renderer/src/lib/thumbCrop'

const it = (title: string, kind: LibraryItem['kind'] = 'file'): LibraryItem => ({ id: title, pluginId: 'files', kind, title, createdAt: 1, updatedAt: 1, author: 'bot', open: { type: 'file', id: title } })

test('list: folders first, then files, one level at a time', () => {
  const items = [it('b.md'), it('a.md'), it('notes/x.md'), it('notes/deep/y.md')]
  const tree = { folders: ['notes', 'notes/deep', 'empty'], files: [{ path: 'notes/x.md', name: 'x.md', updatedAt: 5 }, { path: 'notes/deep/y.md', name: 'y.md', updatedAt: 9 }] }
  const top = listEntries(items, tree, '', false)
  assert.deepEqual(top.map((e) => (e.type === 'folder' ? `d:${e.name}` : e.name)), ['d:empty', 'd:notes', 'a.md', 'b.md'])
  const notes = top.find((e) => e.type === 'folder' && e.name === 'notes')
  assert.ok(notes && notes.type === 'folder' && notes.count === 2 && notes.updatedAt === 9)
  assert.deepEqual(listEntries(items, tree, 'notes', false).map((e) => (e.type === 'folder' ? `d:${e.path}` : e.name)), ['d:notes/deep', 'x.md'])
})

test('list: a search is flat, with no folders', () => {
  const r = listEntries([it('notes/x.md'), it('a.md')], { folders: ['notes'], files: [] }, '', true)
  assert.deepEqual(r.map((e) => e.type), ['file', 'file'])
})

test('crumbs and kind labels', () => {
  assert.deepEqual(crumbs('a/b'), [{ name: 'a', path: 'a' }, { name: 'b', path: 'a/b' }])
  assert.equal(kindLabel(it('r.docx')), 'Word document')
  assert.equal(kindLabel(it('x', 'canvas')), 'Canvas')
  assert.equal(kindLabel(it('walk.webm')), 'Video')
  assert.equal(kindLabel(it('talk.flac')), 'Audio')
})

test('crop: finds the ink and frames the top of it', () => {
  const w = 100, h = 140, d = new Uint8ClampedArray(w * h * 4).fill(255)
  for (let y = 20; y < 30; y++) for (let x = 30; x < 60; x++) { const o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = 0 }
  assert.deepEqual(inkBox(d, w, h), { x0: 30, y0: 20, x1: 60, y1: 30 })
  assert.equal(inkBox(new Uint8ClampedArray(16).fill(255), 2, 2), null)
  const r = cropRect({ x0: 30, y0: 20, x1: 60, y1: 30 }, w, h, 4 / 3)
  assert.equal(r.sw, 50) // half the page width
  assert.equal(r.sx, 28) // from the ink's left edge
  assert.equal(r.sy, 18)
  assert.ok(r.sx >= 0 && r.sx + r.sw <= w && r.sy + r.sh <= h)
})
