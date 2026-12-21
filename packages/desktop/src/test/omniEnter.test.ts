import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validSearchTemplate } from '@boathouse/protocol'
import { parseSuggestions, suggestUrl } from '../shared/searchSuggest'
import { keywordOf, searchUrl, setSearchTemplate, webTarget } from '../shared/webUrl'
import { buildOmni, dotCom, omniOpen, type OmniInput } from '../renderer/src/lib/omniSuggest'

const base: OmniInput = { text: '', page: 'https://current.test/', tabs: [], pins: [], sites: [], top: [], recent: [] }

test('a leading ? forces a search for what follows it, even for text that looks like an address', () => {
  assert.equal(webTarget('?github.com')?.url, searchUrl('github.com'))
  assert.equal(webTarget('?  two words')?.search, true)
  assert.equal(webTarget('?'), null)
  const rows = buildOmni({ ...base, text: '?github.com' }).rows
  assert.equal(rows[0]!.kind, 'search')
  assert.equal(rows[0]!.label, 'github.com')
})

test('*.localhost is loopback (http); other bare hosts stay https', () => {
  assert.equal(webTarget('app.localhost:3000/x')?.url, 'http://app.localhost:3000/x')
  assert.equal(webTarget('example.com')?.url, 'https://example.com/')
})

test('the Custom engine uses the owner template; no valid template falls back to Google; Kagi and Ecosia are built in', () => {
  assert.ok(validSearchTemplate('https://x.test/s?q=%s'))
  assert.ok(!validSearchTemplate('https://x.test/s?q=') && !validSearchTemplate('ftp://x.test/%s') && !validSearchTemplate('nonsense'))
  setSearchTemplate('')
  assert.match(searchUrl('a b', 'custom'), /google\.com\/search\?q=a%20b/)
  setSearchTemplate('https://x.test/s?q=%s')
  assert.equal(searchUrl('a b', 'custom'), 'https://x.test/s?q=a%20b')
  setSearchTemplate('')
  assert.equal(searchUrl('x', 'kagi'), 'https://kagi.com/search?q=x')
  assert.equal(searchUrl('x', 'ecosia'), 'https://www.ecosia.org/search?q=x')
})

test('modified Enter: Cmd/Opt new tab, with Shift background, Shift alone a window, Ctrl the .com completion', () => {
  assert.equal(omniOpen({}), 'same')
  assert.equal(omniOpen({ metaKey: true }), 'tab')
  assert.equal(omniOpen({ altKey: true }), 'tab')
  assert.equal(omniOpen({ metaKey: true, shiftKey: true }), 'background')
  assert.equal(omniOpen({ shiftKey: true }), 'window')
  assert.equal(omniOpen({ ctrlKey: true }), 'com')
  assert.equal(dotCom('github'), 'www.github.com')
  assert.equal(dotCom('a b'), 'a b')
  assert.equal(dotCom('github.com'), 'github.com')
})

test('keywords turn a typed site name into a search of that site', () => {
  assert.equal(keywordOf('Wikipedia.org ')?.label, 'Wikipedia')
  assert.equal(keywordOf('kagi.com')?.label, 'Kagi')
  assert.equal(keywordOf('nope'), undefined)
})

test('search suggestions: each engine answer shape is read, bad answers give none, rows join the search row', () => {
  assert.deepEqual(parseSuggestions(['x', ['x one', 'x two', 'x one']]), ['x one', 'x two'])
  assert.deepEqual(parseSuggestions({ suggestions: ['a', { phrase: 'b' }, 3] }), ['a', 'b'])
  assert.deepEqual(parseSuggestions([{ t: 'k1' }]), ['k1'])
  assert.deepEqual(parseSuggestions('garbage'), [])
  assert.equal(suggestUrl('custom', 'x'), null)
  assert.match(suggestUrl('google', 'a b')!, /q=a%20b$/)
  const r = buildOmni({ ...base, text: 'weather', suggestions: ['weather today', 'weather', 'weather tomorrow'] }).rows
  assert.deepEqual(r.map((x) => x.kind), ['search', 'suggest', 'suggest'])
})
