import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bookmark } from '@boathouse/protocol'
import { BAR, bookmarkOf, fitBar, folderChoices, folderChoicesFor, matchOwn, menuTree } from '../shared/bookmarks'

const b = (id: string, o: Partial<Bookmark> = {}): Bookmark => ({ id, kind: 'url', parent: 'bar', title: id, url: `https://${id}.com/`, pos: 0, at: 1, ...o })
const items = [b('a'), b('dev', { kind: 'folder', pos: 1 }), b('t', { parent: 'dev' }), b('o', { parent: 'other' })]

test('the star finds a page under any spelling of its address', () => {
  assert.equal(bookmarkOf(items, 'http://www.A.com#top')?.id, 'a')
  assert.equal(bookmarkOf(items, 'https://nope.com/'), undefined)
})
test('folder lists carry paths; a folder cannot be offered itself or its children', () => {
  assert.deepEqual(folderChoices(items).map((c) => c.label), ['Bookmarks bar', 'Other bookmarks', 'Bookmarks bar / dev'])
  assert.deepEqual(folderChoicesFor(items, 'dev').map((c) => c.value), ['bar', 'other'])
})
test('own bookmarks match every typed word in the title or address', () => {
  assert.deepEqual(matchOwn(items, 'a.com').map((r) => r.url), ['https://a.com/'])
  assert.equal(matchOwn(items, 'a zzz').length, 0)
})
test('the bar shows what fits and keeps room for the chevron when something is left out', () => {
  const w = [100, 100, 100]
  assert.equal(fitBar(w, 6 + 100 * 3 + BAR.gap * 2 + BAR.trail), 3) // all fit: no chevron needed
  assert.equal(fitBar(w, 6 + 100 * 3 + BAR.gap * 2 + BAR.trail - 1), 2) // one short: the chevron needs its room too
  assert.equal(fitBar(w, 40), 0)
})
test('the menu tree nests folders and splits the bar from Other bookmarks', () => {
  const t = menuTree(items)
  assert.deepEqual(t.bar.map((n) => n.label), ['a', 'dev'])
  assert.equal(t.bar[1]!.children![0]!.url, 'https://t.com/')
  assert.equal(t.other[0]!.label, 'o')
})
