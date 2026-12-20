import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAppChord, webMeaning, type KeyInput } from '../shared/appChords'
import { searchTabs } from '../renderer/src/lib/recentTabs'

const k = (key: string, o: Partial<KeyInput> = {}): KeyInput => ({ key, code: '', shift: false, meta: false, control: false, alt: false, ...o })

test('in a web tab Chrome keys win: tab N, last tab, tab search, history, step', () => {
  assert.deepEqual(webMeaning(k('3', { meta: true }), true, true), { t: 'jump', n: 3 })
  assert.deepEqual(webMeaning(k('9', { meta: true }), true, true), { t: 'jump', n: 'last' })
  assert.deepEqual(webMeaning(k('A', { meta: true, shift: true }), true, true), { t: 'search' })
  assert.deepEqual(webMeaning(k('B', { meta: true, shift: true }), true, true), { t: 'bookbar' }) // the bookmarks bar; elsewhere ⌘⇧B cycles the layout
  assert.equal(webMeaning(k('B', { meta: true, shift: true }), true, false), null)
  assert.deepEqual(webMeaning(k('ArrowLeft', { meta: true }), true, true), { t: 'history', dir: -1 })
  assert.deepEqual(webMeaning(k('ArrowRight', { meta: true, alt: true }), true, true), { t: 'step', dir: 1 })
})
test('elsewhere the app meaning stands, except Ctrl+PageUp/PageDown which step tabs everywhere', () => {
  assert.equal(webMeaning(k('3', { meta: true }), true, false), null)
  assert.equal(webMeaning(k('ArrowLeft', { meta: true }), true, false), null)
  assert.deepEqual(webMeaning(k('PageDown', { control: true }), true, false), { t: 'step', dir: 1 })
  assert.equal(webMeaning(k('3', { control: true }), true, true), null) // Ctrl-digit on the Mac is a section key, not Chrome's
})
test('a web tab forwards ⌘←/→ and ⌘⌥←/→, a Bot page and frames do not', () => {
  assert.equal(isAppChord(k('ArrowLeft', { meta: true }), true, true), true)
  assert.equal(isAppChord(k('ArrowLeft', { meta: true, alt: true }), true, true), true)
  assert.equal(isAppChord(k('ArrowLeft', { meta: true }), true, false), false)
  assert.equal(isAppChord(k('PageUp', { control: true }), true, false), true)
})
test('tab search matches every word in title or address', () => {
  const tabs = [{ title: 'Inbox', u: 'mail.example.com' }, { title: 'Docs', u: 'docs.example.com' }]
  assert.deepEqual(searchTabs(tabs, 'example doc', (t) => t.u).map((t) => t.title), ['Docs'])
  assert.equal(searchTabs(tabs, '').length, 2)
})
