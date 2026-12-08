import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { addPin, isPinned, leavesSite, movePin, pinLabel, pinnedSites, readPins, removePin, renamePin, resetPins, sanitizePins, siteHue, siteLetter, titleCount, patchPin, PIN_MAX } from '../renderer/src/lib/pinnedSites'

beforeEach(() => resetPins())

test('pins keep their order, survive a round trip through the saved form, and reject repeats', () => {
  assert.ok(addPin({ id: 'a', url: 'https://mail.example.com/', title: 'Inbox' }))
  assert.ok(addPin({ id: 'b', url: 'https://cal.example.com/', title: 'Calendar' }))
  assert.ok(addPin({ id: 'c', url: 'https://docs.example.com/', title: 'Docs' }))
  assert.equal(addPin({ id: 'a', url: 'https://x.com/', title: 'dup' }), false)
  assert.deepEqual(pinnedSites().map((p) => p.id), ['a', 'b', 'c'])
  assert.equal(pinnedSites()[0]!.home, 'https://mail.example.com/')
  movePin('c', 'a'); assert.deepEqual(pinnedSites().map((p) => p.id), ['c', 'a', 'b'])
  movePin('c', null); assert.deepEqual(pinnedSites().map((p) => p.id), ['a', 'b', 'c'])
  movePin('a', 'a'); movePin('zzz', 'a'); assert.deepEqual(pinnedSites().map((p) => p.id), ['a', 'b', 'c'])
  patchPin('a', { url: 'https://mail.example.com/u/1', title: 'Inbox (2)' })
  assert.equal(pinnedSites()[0]!.home, 'https://mail.example.com/', 'home stays the address it was pinned at')
  removePin('b')
  assert.equal(isPinned('b'), false)
  const saved = JSON.parse(JSON.stringify(pinnedSites()))
  assert.deepEqual(sanitizePins(saved), pinnedSites())
})

test('rename sets and clears the label; the label falls back to title then host', () => {
  addPin({ id: 'a', url: 'https://www.example.com/x', title: '' })
  assert.equal(pinLabel(pinnedSites()[0]!), 'example.com')
  patchPin('a', { title: 'Example' }); assert.equal(pinLabel(pinnedSites()[0]!), 'Example')
  renamePin('a', '  Work mail '); assert.equal(pinLabel(pinnedSites()[0]!), 'Work mail')
  renamePin('a', ' '); assert.equal(pinLabel(pinnedSites()[0]!), 'Example')
})

test('saved data is sanitized: no address, a bad icon or a repeat is dropped; the list is capped', () => {
  const l = sanitizePins([{ id: 'a', url: 'https://a.com/', icon: 'javascript:1' }, { id: 'a', url: 'https://b.com/' }, { id: '', url: 'x' }, { id: 'n' }, 7, { id: 'ok', url: 'https://c.com/', icon: 'data:image/png;base64,AAAA', iconOf: 'https://c.com' }])
  assert.deepEqual(l.map((p) => p.id), ['a', 'ok'])
  assert.equal(l[0]!.icon, undefined)
  assert.equal(l[1]!.icon, 'data:image/png;base64,AAAA')
  assert.equal(sanitizePins(Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, url: 'https://a.com/' }))).length, PIN_MAX)
  assert.deepEqual(readPins({ getItem: () => 'not json', setItem() {} }), [])
})

test('title counts read Gmail-style unread numbers, not years', () => {
  assert.equal(titleCount('Inbox (3) - me@gmail.com - Gmail'), 3)
  assert.equal(titleCount('(12) Home / X'), 12)
  assert.equal(titleCount('Report (2020) - Site'), 0)
  assert.equal(titleCount('Calendar - Week of Dec 1'), 0)
  assert.equal(titleCount('Inbox (0)'), 0)
  assert.equal(titleCount('Docs - Notes (4)'), 0, 'a count after the site separator is not the page count')
})

test('tile fallbacks: a stable hue per site and its first letter', () => {
  assert.equal(siteHue('https://mail.example.com/'), siteHue('https://www.example.com/x'))
  assert.notEqual(siteHue('https://example.com/'), siteHue('https://other.org/'))
  assert.equal(siteLetter({ url: 'https://www.notion.so/', title: '' }), 'N')
  assert.equal(siteLetter({ url: 'https://mail.example.com/', title: '', name: 'work' }), 'W')
})

test('a pinned page stays on its site; other sites go to a tab, sign-in providers stay', () => {
  assert.equal(leavesSite('https://mail.google.com/', 'https://calendar.google.com/'), false)
  assert.equal(leavesSite('https://app.example.com/', 'https://news.org/story'), true)
  assert.equal(leavesSite('https://app.example.com/', 'https://login.microsoftonline.com/x'), false)
  assert.equal(leavesSite('bad', 'https://a.com/'), false)
})
