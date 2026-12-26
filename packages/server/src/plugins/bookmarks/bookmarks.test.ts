import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canMove, cleanUrl, planImport, importedIds, type Bookmark } from './model.js'

let n = 0
const id = () => `id${++n}`
const row = (b: Partial<Bookmark> & { id: string }): Bookmark => ({ kind: 'url', parent: 'bar', title: b.id, pos: 0, at: 1, ...b })

test('only web addresses are bookmarks', () => {
  assert.equal(cleanUrl('https://example.com/a#x'), 'https://example.com/a#x')
  for (const u of ['javascript:1', 'file:///etc/passwd', 'chrome://settings', 'https://u:p@x.com/', '', 'nope']) assert.equal(cleanUrl(u), null, u)
})

test('a folder cannot move into itself or below itself; roots and other folders are fine', () => {
  const rows = [row({ id: 'a', kind: 'folder' }), row({ id: 'b', kind: 'folder', parent: 'a' }), row({ id: 'u', parent: 'b' })]
  assert.equal(canMove(rows, 'a', 'b'), false)
  assert.equal(canMove(rows, 'a', 'a'), false)
  assert.equal(canMove(rows, 'b', 'other'), true)
  assert.equal(canMove(rows, 'u', 'a'), true)
  assert.equal(canMove(rows, 'u', 'u'), false) // a bookmark is not a folder
  assert.equal(canMove(rows, 'u', 'nope'), false)
})

test('import: folders are made once, duplicates in the same place skipped, bad addresses dropped', () => {
  const made = planImport([], [
    { title: 'A', url: 'https://a.com/' },
    { title: 'A again', url: 'https://a.com/' },
    { title: 'B', url: 'https://b.com/', path: 'bar/Dev/Tools' },
    { title: 'C', url: 'https://c.com/', path: 'bar/Dev' },
    { title: 'N', url: 'https://n.com/', path: 'other/News' },
    { title: 'bad', url: 'javascript:1', path: 'bar' },
  ], id, 5)
  assert.equal(made.filter((m) => m.kind === 'url').length, 4)
  assert.equal(made.filter((m) => m.kind === 'folder' && m.title === 'Dev').length, 1)
  const dev = made.find((m) => m.title === 'Dev')!, tools = made.find((m) => m.title === 'Tools')!
  assert.equal(dev.parent, 'bar'); assert.equal(tools.parent, dev.id)
  assert.equal(made.find((m) => m.title === 'News')!.parent, 'other')
  assert.equal(planImport(made, [{ title: 'A', url: 'https://a.com/' }], id, 6).length, 0) // a second import adds nothing
})

test('removing imported data takes the copied bookmarks and their empty folders, not the owner\'s own', () => {
  const made = planImport([], [{ title: 'A', url: 'https://a.com/', path: 'bar/Dev/Tools' }, { title: 'B', url: 'https://b.com/', path: 'other/News' }], id, 1)
  const news = made.find((r) => r.title === 'News')!
  const rows = [...made, row({ id: 'mine', parent: news.id }), row({ id: 'alone' })]
  const left = rows.filter((r) => !importedIds(rows).includes(r.id)).map((r) => r.title).sort()
  assert.deepEqual(left, ['News', 'alone', 'mine'])
})
