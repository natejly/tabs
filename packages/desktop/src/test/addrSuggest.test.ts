import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OwnerSite } from '@boathouse/protocol'
import { addrRows, stepRow, suffixOf } from '../renderer/src/lib/addrSuggest'
import type { OPage } from '../renderer/src/lib/openBox'

const site = (url: string, kind: OwnerSite['kind'] = 'visited'): OwnerSite => ({ kind, url, title: url, at: 1 })
const page = (tabId: string, title: string, url: string, kind: 'web' | 'browser' = 'web'): OPage => ({ tabId, kind, ref: tabId, botId: 'b', title, host: '', url, driven: kind === 'browser' })

test('rows: sites, then open tabs, then the search row named for the engine; at most 8', () => {
  const owner = Array.from({ length: 9 }, (_, i) => site(`https://ex${i}.com/`))
  const rows = addrRows('ex', owner, [page('web:1', 'Example', 'https://example.org/'), page('web:2', 'Other', 'https://o.org/'), page('web:3', 'Ex two', 'https://x.org/'), page('web:4', 'Ex three', 'https://y.org/')], 'web:9', 'bing')
  assert.equal(rows.length, 8)
  assert.deepEqual(rows.map((r) => r.k), ['site', 'site', 'site', 'site', 'site', 'tab', 'tab', 'search'])
  const last = rows.at(-1)!
  assert.ok(last.k === 'search' && last.label === 'Search Bing for “ex”' && last.url.startsWith('https://www.bing.com/search?q=ex'))
})

test('rows: Google is the default engine, the current tab and Bot-driven pages never offered, empty text gives nothing', () => {
  const rows = addrRows('ex', [], [page('web:1', 'Example', 'https://e.org/'), page('browser:2', 'Example', 'https://e.org/', 'browser')], 'web:1')
  assert.deepEqual(rows.map((r) => r.k), ['search'])
  assert.ok(rows[0]!.k === 'search' && rows[0]!.label.startsWith('Search Google for'))
  assert.deepEqual(addrRows('  ', [site('https://a.com/')], [], 'x'), [])
})

test('stepRow wraps through "none" like Chrome, and does not move over an empty list', () => {
  assert.equal(stepRow(-1, 3, 1), 0); assert.equal(stepRow(2, 3, 1), -1); assert.equal(stepRow(-1, 3, -1), 2); assert.equal(stepRow(0, 3, -1), -1); assert.equal(stepRow(-1, 0, 1), -1)
})

test('suffixOf: only a real extension of what was typed, case kept as typed', () => {
  assert.equal(suffixOf('gith', 'github.com'), 'ub.com')
  assert.equal(suffixOf('GITH', 'github.com'), 'ub.com')
  assert.equal(suffixOf('github.com', 'github.com'), '')
  assert.equal(suffixOf('x', 'github.com'), '')
  assert.equal(suffixOf('x', undefined), '')
})
