import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OwnerSite } from '@boathouse/protocol'
import { boxModel, pagesOf, type BoxSource } from '../renderer/src/lib/openBox'

const site = (url: string, title = url, kind: OwnerSite['kind'] = 'visited'): OwnerSite => ({ kind, url, title, at: 1 })
const none = { favorites: [], recent: [] }
const src = (o: Partial<BoxSource> = {}): BoxSource => ({ sites: [], home: none, pages: [], files: [], ...o })

test('nothing imported: three actions, no favorites or recents, no errors', () => {
  const m = boxModel('', src())
  assert.deepEqual(m.actions.map((r) => r.label), ['New browser page', 'Open a file…', 'From Library'])
  assert.equal(m.favorites.length + m.recent.length, 0)
  assert.equal(m.all.length, 3)
})

test('imported favorites and recent pages follow the actions, each opening a page', () => {
  const m = boxModel('', src({ home: { favorites: [site('https://mail.test/', 'Mail', 'bookmark')], recent: [site('https://news.test/', 'News')] } }))
  assert.deepEqual(m.all.map((r) => r.group), ['Open', 'Open', 'Open', 'Favorites', 'Recent'])
  assert.deepEqual(m.favorites[0]!.act, { do: 'web', url: 'https://mail.test/' })
})

test('typed text: what Enter does comes first (go to an address, or search)', () => {
  assert.deepEqual(boxModel('example.com', src()).results[0]!.act, { do: 'web', url: 'https://example.com/' })
  const s = boxModel('cheap flights', src())
  assert.match(s.results[0]!.label, /^Search for/)
  assert.equal((s.results[0]!.act as { url: string }).url.includes('cheap%20flights'), true)
})

test('typed text also finds open pages, history and Library files', () => {
  const pages = pagesOf([{ id: 'web:w1', kind: 'web', botId: 'a', ref: 'w1', title: 'Lisbon guide' }, { id: 'web:w2', kind: 'web', botId: 'a', ref: 'w2', title: 'New page' }], (r) => ({ w1: 'https://travel.test/lisbon', w2: '' }[r] ?? ''))
  assert.equal(pages.length, 1) // a blank page is not a page
  const m = boxModel('lisbon', src({ pages, sites: [site('https://travel.test/lisbon/food', 'Lisbon food')], files: [{ item: { type: 'file', id: 'f1', title: 'Lisbon plan.md' }, botId: 'a', updatedAt: 5 }] }))
  assert.deepEqual(m.results.map((r) => r.group), ['Open', 'Pages open', 'History', 'Files'])
  assert.deepEqual(m.results[1]!.act, { do: 'switch', id: 'web:w1' })
  assert.equal((m.results[3]!.act as { item: { kind: string } }).item.kind, 'file')
})

test('file mode lists Library files newest first', () => {
  const m = boxModel('', src({ fileMode: true, files: [{ item: { type: 'file', id: 'a', title: 'Old' }, botId: 'a', updatedAt: 1 }, { item: { type: 'canvas', id: 'b', title: 'New' }, botId: 'a', updatedAt: 9 }] }))
  assert.deepEqual(m.results.map((r) => r.label), ['New', 'Old'])
})

test('file mode narrows by the typed name and never offers a web search', () => {
  const files = [{ item: { type: 'file' as const, id: 'a', title: 'notes.md' }, botId: 'a', updatedAt: 1 }, { item: { type: 'file' as const, id: 'b', title: 'plan.md' }, botId: 'a', updatedAt: 2 }]
  assert.deepEqual(boxModel('notes', src({ fileMode: true, files })).results.map((r) => r.label), ['notes.md'])
}) 

test('the address bar: the same rows start from the current address (a go row first), so Enter loads it', () => {
  const m = boxModel('http://127.0.0.1:3000/', src())
  assert.equal(m.results[0]!.id, 'go')
  assert.deepEqual(m.results[0]!.act, { do: 'web', url: 'http://127.0.0.1:3000/' })
})
