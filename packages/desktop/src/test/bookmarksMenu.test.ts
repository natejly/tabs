import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bookmark } from '@boathouse/protocol'
import { BAR_ITEM, bookmarksSubmenu, withBookmarks } from '../main/bookmarksMenuLogic'

const b = (id: string, o: Partial<Bookmark> = {}): Bookmark => ({ id, kind: 'url', parent: 'bar', title: id, url: `https://${id}.com/`, pos: 0, at: 1, ...o })

test('the Bookmarks menu lists the bar, folders as submenus, then Other Bookmarks; a click sends the page', () => {
  const sent: string[] = []
  const m = bookmarksSubmenu([b('a'), b('dev', { kind: 'folder', pos: 1 }), b('t', { parent: 'dev' })], true, (x) => sent.push(x))
  assert.deepEqual(m.slice(0, 5).map((i) => i.label), ['Bookmark Manager', undefined, 'Bookmark This Tab', 'Bookmark All Tabs', BAR_ITEM])
  assert.equal(m[4]!.checked, true)
  const dev = m.find((i) => i.label === 'dev')!
  ;(dev.submenu![0]!.click as () => void)()
  ;(m.find((i) => i.label === 'a')!.click as () => void)()
  assert.deepEqual(sent, ['open:https://t.com/', 'open:https://a.com/'])
  assert.equal(m[m.length - 1]!.label, 'Other Bookmarks')
})
test('only the Bookmarks menu and the View check change', () => {
  const tree = [{ label: 'File' }, { label: 'Bookmarks', submenu: [] }, { role: 'viewMenu', submenu: [{ label: BAR_ITEM, checked: false }, { label: 'Zoom' }] }]
  const out = withBookmarks(tree, [], true, () => {})
  assert.equal(out[0], tree[0])
  assert.ok(out[1]!.submenu!.length > 3)
  assert.equal(out[2]!.submenu![0]!.checked, true)
})
