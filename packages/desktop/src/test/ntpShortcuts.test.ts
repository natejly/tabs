import assert from 'node:assert/strict'
import test from 'node:test'
import type { OwnerSite } from '@boathouse/protocol'
import { cleanNtp, dropShortcut, EMPTY_NTP, gridStep, hasShortcut, NTP_SHOW, undropShortcut, putShortcut, shortcutOf, shortcutSites, togglePart } from '../renderer/src/lib/ntpShortcuts'

const site = (url: string, title = url): OwnerSite => ({ kind: 'visited', url, title, at: 1 })
const urls = (p: Parameters<typeof shortcutSites>[0], top: OwnerSite[]) => shortcutSites(p, top).map((s) => s.url)

test('own shortcuts lead, then most visited, no site twice, ten at most', () => {
  const p = { ...EMPTY_NTP, mine: [{ title: 'Mail', url: 'https://mail.test/' }] }
  assert.deepEqual(urls(p, [site('https://mail.test/'), site('https://news.test/')]), ['https://mail.test/', 'https://news.test/'])
  assert.equal(shortcutSites(p, Array.from({ length: 20 }, (_, i) => site(`https://s${i}.test/`))).length, NTP_SHOW)
  assert.deepEqual(urls(togglePart(p, 'sites'), [site('https://news.test/')]), ['https://mail.test/'], 'switched off: only the owner\'s own')
})

test('removing a visited site keeps it away; adding it back brings it back', () => {
  const top = [site('https://a.test/'), site('https://b.test/')]
  const p = dropShortcut(EMPTY_NTP, top[0]!)
  assert.deepEqual(urls(p, top), ['https://b.test/'])
  assert.deepEqual(urls(putShortcut(p, { title: 'A', url: 'https://a.test/' }), top), ['https://a.test/', 'https://b.test/'])
})

test('editing: an own shortcut keeps its place; a visited one becomes the owner\'s and leaves no copy', () => {
  const p = { ...EMPTY_NTP, mine: [{ title: 'One', url: 'https://one.test/' }, { title: 'Two', url: 'https://two.test/' }] }
  assert.deepEqual(putShortcut(p, { title: 'Uno', url: 'https://uno.test/' }, { url: 'https://one.test/', mine: true }).mine.map((s) => s.title), ['Uno', 'Two'])
  const q = putShortcut(EMPTY_NTP, { title: 'Docs', url: 'https://a.test/docs' }, { url: 'https://a.test/' })
  assert.deepEqual(urls(q, [site('https://a.test/')]), ['https://a.test/docs'])
})

test('Undo puts back only the removed shortcut; an address already used is known', () => {
  const mine = ['a', 'b', 'c'].map((n) => ({ title: n, url: `https://${n}.test/` }))
  const was = { ...EMPTY_NTP, mine }
  const later = putShortcut(dropShortcut(was, { url: 'https://b.test/', mine: true }), { title: 'later', url: 'https://later.test/' })
  const back = undropShortcut(later, was, 'https://b.test/')
  assert.deepEqual(back.mine.map((s) => s.title), ['a', 'b', 'c', 'later'])
  assert.deepEqual(back.hidden, [])
  const top = [site('https://v.test/')]
  assert.deepEqual(urls(undropShortcut(dropShortcut(EMPTY_NTP, top[0]!), EMPTY_NTP, 'https://v.test/'), top), ['https://v.test/'])
  assert.equal(hasShortcut(was, 'https://b.test'), true)
  assert.equal(hasShortcut(was, 'https://b.test/', { url: 'https://b.test/' }), false, 'its own address while editing')
  assert.equal(hasShortcut(was, 'https://c.test/', { url: 'https://b.test/' }), true)
})

test('an address is needed: a bare host works, a search or another scheme does not', () => {
  assert.deepEqual(shortcutOf('', 'github.com'), { title: 'github.com', url: 'https://github.com/' })
  assert.equal(shortcutOf('x', 'how to cook'), null)
  assert.equal(shortcutOf('x', 'javascript:alert(1)'), null)
  assert.equal(shortcutOf('x', 'file:///etc/passwd'), null)
})

test('damaged storage costs only its bad rows', () => {
  assert.deepEqual(cleanNtp('nope'), EMPTY_NTP)
  assert.deepEqual(cleanNtp({ mine: [null, { url: 'javascript:1' }, { url: 'https://ok.test/', title: 3 }], hidden: [1, 'k'], off: ['favorites', 'library', 'x'] }), { mine: [{ title: 'https://ok.test/', url: 'https://ok.test/' }], hidden: ['k'], off: ['library'] })
})

test('arrows move over the tile grid by place, not by order', () => {
  const at = (x: number, y: number) => ({ x, y, w: 100, h: 100 })
  const five = [at(0, 0), at(100, 0), at(200, 0), at(50, 120), at(150, 120)] // three, then two centred under them
  assert.equal(gridStep(five, -1, 'down'), 0)
  assert.equal(gridStep(five, 2, 'down'), 4)
  assert.equal(gridStep(five, 3, 'up'), 0)
  assert.equal(gridStep(five, 4, 'down'), 4)
  assert.equal(gridStep(five, 0, 'left'), 0)
  assert.equal(gridStep(five, 1, 'right'), 2)
})
