import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OwnerSite } from '@boathouse/protocol'
import { addrKey, buildOmni, completion, matchSplit, MAX_ROWS, textScore, type OmniInput } from '../renderer/src/lib/omniSuggest'

const site = (url: string, title: string, kind: OwnerSite['kind'] = 'visited', visits = 1): OwnerSite => ({ kind, title, url, at: 1, visits })
const base: OmniInput = { text: '', page: 'https://current.test/', tabs: [], pins: [], sites: [], top: [], recent: [] }
const kinds = (i: Partial<OmniInput>) => buildOmni({ ...base, ...i }).rows.map((r) => r.kind)

test('completion: only a real extension of what was typed, scheme and www ignored, typed case kept', () => {
  assert.equal(completion('gith', 'https://github.com/'), 'github.com')
  assert.equal(completion('GITH', 'https://www.github.com/x'), 'GITHub.com', 'no path typed: completes the host')
  assert.equal(completion('github.com/na', 'https://github.com/natejly/tabs'), 'github.com/natejly/tabs', 'a path typed: completes the address')
  assert.equal(completion('https://gi', 'https://github.com/'), 'https://github.com')
  assert.equal(completion('github.com', 'https://github.com/'), undefined)
  assert.equal(completion('x', 'https://github.com/'), undefined)
  assert.equal(completion('git hub', 'https://github.com/'), undefined)
})

test('textScore ranks address start over title words over substrings', () => {
  assert.ok(textScore('doc', 'https://docs.test/', 'Home') > textScore('doc', 'https://a.test/', 'My docs'))
  assert.ok(textScore('doc', 'https://a.test/', 'My docs') > textScore('doc', 'https://a.test/', 'Undocumented'))
  assert.equal(textScore('zzz', 'https://a.test/', 'Home'), 0)
})

test('before typing: open tabs, pinned sites, most visited, then recent; the page itself and repeats are left out', () => {
  const r = buildOmni({
    ...base,
    tabs: [{ id: 't1', title: 'Mail', url: 'https://mail.test/' }],
    pins: [{ id: 'p1', name: 'Board', title: 'Board', url: 'https://board.test/', home: 'https://board.test/' }],
    top: [site('https://news.test/', 'News', 'visited', 9), site('https://current.test/', 'Here'), site('https://mail.test/', 'Mail again')],
    recent: [site('https://news.test/', 'News'), site('https://new.test/', 'New')],
  })
  assert.deepEqual(r.rows.map((x) => `${x.kind}:${x.label}`), ['tab:Mail', 'pin:Board', 'site:News', 'site:New'])
  assert.equal(r.inline, undefined)
  assert.equal(r.rows[0]!.tabId, 't1')
  assert.deepEqual(kinds({ text: 'https://current.test/' }), [], 'text that is the page itself counts as nothing typed')
})

test('typing a prefix puts the matching row first and completes it inline', () => {
  const r = buildOmni({ ...base, text: 'gi', sites: [site('https://github.com/', 'GitHub', 'visited', 5), site('https://gist.test/', 'Gist')] })
  assert.equal(r.inline, 'github.com')
  assert.equal(r.rows[0]!.url, 'https://github.com/')
  assert.equal(r.rows[r.rows.length - 1]!.kind, 'search')
  assert.equal(r.rows.at(-1)!.url, 'https://www.google.com/search?q=gi')
})

test('inline completes the host and Enter goes to the site, even when only a deep page was visited', () => {
  const r = buildOmni({ ...base, text: 'gith', sites: [site('https://github.com/natejly/tabs', 'natejly/tabs', 'visited', 5)] })
  assert.equal(r.inline, 'github.com')
  assert.equal(r.rows[0]!.kind, 'go')
  assert.equal(r.rows[0]!.url, 'https://github.com/')
  assert.equal(r.rows[1]!.url, 'https://github.com/natejly/tabs')
})

test('a pinned site and an open tab are matched while typing; a tab beats its own history row', () => {
  const r = buildOmni({
    ...base, text: 'mai',
    tabs: [{ id: 't1', title: 'Inbox', url: 'https://mail.test/inbox' }],
    pins: [{ id: 'p1', title: 'Mail', url: 'https://mail.test/', home: 'https://mail.test/' }],
    sites: [site('https://mail.test/inbox', 'Inbox (history)'), site('https://maine.test/', 'Maine')],
  })
  assert.deepEqual(r.rows.map((x) => x.kind), ['pin', 'tab', 'site', 'search'])
  assert.equal(r.rows[0]!.pinId, 'p1')
  assert.equal(r.inline, 'mail.test')
})

test('no inline for text with a space or already complete; an address typed is "Go to", other text is a search first', () => {
  assert.equal(buildOmni({ ...base, text: 'git hub', sites: [site('https://github.com/', 'GitHub')] }).inline, undefined)
  assert.equal(kinds({ text: 'git hub' })[0], 'search')
  assert.equal(buildOmni({ ...base, text: 'example.dev' }).rows[0]!.kind, 'go')
  assert.equal(buildOmni({ ...base, text: 'example.dev' }).rows[0]!.url, 'https://example.dev/')
  assert.equal(buildOmni({ ...base, text: 'github.com', sites: [site('https://github.com/', 'GitHub')] }).inline, undefined)
  assert.equal(kinds({ text: 'what is css' })[0], 'search')
})

test('only history rows can be forgotten; bookmarks cannot; unusable addresses are dropped; the list is capped', () => {
  const sites = [site('https://a.test/', 'A', 'visited'), site('https://b.test/', 'B', 'bookmark'), site('javascript:alert(1)', 'Bad'), site('chrome://settings', 'Chrome')]
  const rows = buildOmni({ ...base, text: 'test', sites }).rows
  assert.equal(rows.find((r) => r.label === 'A')!.forget, true)
  assert.equal(rows.find((r) => r.label === 'B')!.forget, undefined)
  assert.equal(rows.some((r) => /javascript|chrome:/.test(r.url)), false)
  const many = Array.from({ length: 20 }, (_, i) => site(`https://s${i}.test/`, `S${i}`))
  assert.equal(buildOmni({ ...base, text: 's', sites: many }).rows.length, MAX_ROWS)
  assert.equal(buildOmni({ ...base, top: many }).rows.length, MAX_ROWS)
})

test('addrKey: scheme, www and the trailing slash do not make two addresses different', () => {
  assert.equal(addrKey('https://www.A.test/'), addrKey('http://a.test'))
})

test('matchSplit splits around the first case-insensitive match and leaves a miss whole', () => {
  assert.deepEqual(matchSplit('GitHub: natejly', 'git'), ['', 'Git', 'Hub: natejly'])
  assert.deepEqual(matchSplit('example.com', ' '), ['example.com', '', ''])
  assert.deepEqual(matchSplit('example.com', 'zzz'), ['example.com', '', ''])
})
