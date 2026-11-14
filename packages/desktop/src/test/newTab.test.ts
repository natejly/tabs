import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newTabModel, pagesOf, type NewTabSource } from '../renderer/src/lib/newTab'
import type { OBot } from '../renderer/src/lib/omnibox'
import { wbInit, wbReducer, type OpenTab, type WbTab, type WbAction, type WbState } from '../renderer/src/lib/workbench'

const NOW = 1_000_000_000_000, DAY = 86_400_000
const bots: OBot[] = [{ id: 'k', name: 'Kite', status: 'idle' }, { id: 'h', name: 'Hex', status: 'working' }]
const tabs: WbTab[] = [
  { id: 'web:w1', kind: 'web', botId: 'k', ref: 'w1', title: 'Rate limits - Linden Docs' },
  { id: 'browser:https://harbor.example.com/', kind: 'browser', botId: 'k', ref: 'https://harbor.example.com/', title: 'Browser' },
  { id: 'web:w2', kind: 'web', botId: 'k', ref: 'w2', title: 'New tab' }, // blank: not a page
]
const urls: Record<string, string> = { w1: 'https://docs.example.dev/rate', w2: '' }
const pages = pagesOf(tabs, (r) => urls[r] ?? '')
const src: NewTabSource = {
  bots, focusBot: bots[0], now: NOW, browser: true, pages, words: { t1: 'Ready' }, web: true,
  threads: [{ id: 't1', botId: 'k', title: 'Plan the Lisbon trip', lastActivityAt: NOW - 3_600_000 }, { id: 't2', botId: 'k', title: 'New thread', lastActivityAt: NOW }, { id: 't3', botId: 'h', title: 'Fix auth test', lastActivityAt: NOW - 2 * DAY, hot: true }, { id: 't4', botId: 'k', title: 'Old lisbon notes', lastActivityAt: NOW - 9 * DAY, archived: true }],
  items: [
    { kind: 'file', item: { type: 'file', id: 'f1', title: 'notes.md' }, botId: 'k', updatedAt: NOW - DAY },
    { kind: 'canvas', item: { type: 'canvas', id: 'c1', title: 'Venue shortlist' }, botId: 'k', updatedAt: NOW - DAY },
  ],
}
const run = (acts: WbAction[], s: WbState = wbInit): WbState => acts.reduce(wbReducer, s)
const th = (ref: string, botId = 'k'): OpenTab => ({ kind: 'thread', ref, botId, title: ref })
const blank = (ref = 'n1', botId = 'k'): OpenTab => ({ kind: 'new', ref, botId, title: 'New tab' })

test('empty: Bots, then four tiles, then a short Recent list mixing threads, files, canvases and open pages', () => {
  const m = newTabModel('', src)
  assert.deepEqual(m.bots.map((x) => x.label), ['Kite', 'Hex'])
  assert.deepEqual(m.tiles.map((x) => x.label), ['Browser', 'File', 'Canvas', 'Preview'])
  // open pages first, then hot and recent threads, files, canvases; capped at five; "New thread" is not listed
  assert.deepEqual(m.recent.map((x) => x.label), ['Rate limits - Linden Docs', 'harbor.example.com', 'Fix auth test', 'Plan the Lisbon trip', 'notes.md'])
  assert.deepEqual(m.all.map((x) => x.label), [...m.bots, ...m.tiles, ...m.recent].map((x) => x.label))
  assert.equal(m.all[m.best]!.label, 'Kite') // the focus Bot is pre-selected
  assert.deepEqual(m.bots[0]!.main, { do: 'main', botId: 'k' })
  assert.equal(newTabModel('', { ...src, web: false }).tiles.some((x) => x.label === 'Browser'), false)
  assert.equal(m.recent.find((x) => x.label === 'Plan the Lisbon trip')!.status, 'Ready')
  assert.equal(m.recent.some((x) => x.sub?.includes('Archived')), false)
  assert.deepEqual(m.tiles[0]!.act, { do: 'web', botId: 'k' }) // blank Browser tab, address bar focused
  assert.deepEqual(m.tiles[1]!.act, { do: 'library' })
  assert.equal(m.results.length, 0)
})

test('open pages: from web and Bot-browser tabs, a blank Browser tab is not one; a Bot-driven page says so', () => {
  assert.deepEqual(pages.map((p) => [p.tabId, p.host, p.driven]), [['web:w1', 'docs.example.dev', false], ['browser:https://harbor.example.com/', 'harbor.example.com', true]])
  const m = newTabModel('', src)
  assert.equal(m.recent.find((x) => x.label === 'harbor.example.com')!.sub, 'harbor.example.com · Kite is driving')
})

test('open pages: picking one focuses the tab that is open, never a second copy', () => {
  const pick = newTabModel('rate limits', src).all[0]!
  assert.equal(pick.kind, 'page')
  const act = pick.act as { tab: OpenTab }
  assert.equal(act.tab.id, 'web:w1')
  const s0 = run([{ t: 'open', tab: th('t1') }, { t: 'open', tab: { kind: 'web', ref: 'w1', botId: 'k', title: 'Rate limits' } }, { t: 'open', tab: blank() }])
  const s = run([{ t: 'replace', id: 'new:n1', tab: act.tab }], s0)
  assert.deepEqual(s.tabs.map((t) => t.id), ['thread:t1', 'web:w1'])
  assert.equal(s.focus, 'web:w1')
  // a typed address of an open page finds it first, before "Open in Browser"
  const url = newTabModel('docs.example.dev/rate', src)
  assert.equal(url.all[0]!.kind, 'page')
  assert.equal(url.all[url.best]!.kind, 'page')
})

test('typing swaps the page for one result list and pre-selects the best match', () => {
  const m = newTabModel('lisbon', src)
  assert.ok(m.results.some((x) => x.label === 'Plan the Lisbon trip') && m.results.some((x) => x.label === 'Old lisbon notes'))
  assert.equal(m.all[m.best]!.label, 'Plan the Lisbon trip') // active beats archived
  assert.equal(m.bots.length + m.tiles.length + m.recent.length, 0)
  const hex = newTabModel('hex', src)
  assert.equal(hex.all[hex.best]!.label, 'Hex') // Bot name first
  assert.ok(hex.results.filter((x) => x.kind === 'thread').every((x) => x.botId === 'h')) // its threads follow
  assert.deepEqual(newTabModel('browser', src).results.map((x) => x.label).slice(0, 1), ['Browser']) // a Start tile
  assert.equal(newTabModel('zzzz nothing', { ...src, web: false }).all.length, 0)
  assert.equal(newTabModel('', { ...src, bots: [bots[1]!], focusBot: bots[1] }).tiles.every((x) => x.botId === 'h'), true)
})

test('without the owner Browser (outside Dev mode) the Browser tile becomes the Bot browser', () => {
  const t = newTabModel('', { ...src, web: false }).tiles[0]!
  assert.equal(t.label, 'Bot browser')
  assert.deepEqual(t.act, { do: 'open', tab: { kind: 'browser', ref: 'k', botId: 'k', title: 'Browser' } })
})

test('Canvas tile opens recent canvases and New canvas; nothing is sent', () => {
  const t = newTabModel('', src).tiles.find((x) => x.label === 'Canvas')!
  assert.deepEqual(t.act, { do: 'canvases' })
  assert.equal(newTabModel('', src).all.some((x) => x.act.do === 'thread' && (x.act as { message?: string }).message), false)
})

test('archived threads: found by search and labeled, restore on pick; the page does not list them', () => {
  const c = newTabModel('old lisbon', src).all[0]!
  assert.equal(c.sub, 'Kite · Archived')
  assert.equal(c.act.do, 'restore')
  assert.equal(newTabModel('', src).all.some((x) => x.label === 'Old lisbon notes'), false)
})

test('typing routes: localhost is a Preview, other URLs Browser then Bot browser then external, @bot messages, words search', () => {
  assert.deepEqual((newTabModel('localhost:3000', src).all[0]!.act as { tab: OpenTab }).tab.kind, 'preview')
  assert.deepEqual(newTabModel('example.com', src).results.map((x) => x.act.do).slice(0, 3), ['web', 'open', 'external'])
  assert.deepEqual(newTabModel('@hex plan lunch', src).all[0]!.act, { do: 'thread', botId: 'h', message: 'plan lunch' })
  const words = newTabModel('best pizza near me', src).all
  assert.deepEqual(words.at(-1)!.act, { do: 'web', botId: 'k', url: 'https://www.google.com/search?q=best%20pizza%20near%20me' })
  assert.equal(newTabModel('@hex plan lunch', src).all.some((x) => x.act.do === 'web'), false)
  assert.equal(newTabModel('example.com', { ...src, web: false }).all.some((x) => x.act.do === 'web'), false)
})

test('replace: the blank tab becomes the pick, same strip and pane position', () => {
  const s0 = run([{ t: 'open', tab: th('t1') }, { t: 'open', tab: blank() }, { t: 'open', tab: th('t2', 'h') }, { t: 'focus', id: 'new:n1' }])
  const s = run([{ t: 'replace', id: 'new:n1', tab: { kind: 'file', ref: 'file:f1', botId: 'k', title: 'notes.md' } }], s0)
  assert.deepEqual(s.tabs.map((t) => t.id), ['thread:t1', 'file:file:f1', 'thread:t2'])
  assert.equal(s.focus, 'file:file:f1')
  assert.equal(s.last.k, 'file:file:f1')
  // tiled: the pane keeps its place
  const tiled = run([{ t: 'replace', id: 'new:n1', tab: th('t9') }], run([{ t: 'focus', id: 'thread:t1' }, { t: 'drop', id: 'new:n1', target: 'thread:t1', zone: 'right' }], s0))
  assert.deepEqual(tiled.layout && 'a' in tiled.layout ? [tiled.layout.a, tiled.layout.b] : [], [{ bot: 'thread:t1' }, { bot: 'thread:t9' }])
})

test('replace: a pick that is already open focuses it and the blank goes; a gone blank just opens', () => {
  const s0 = run([{ t: 'open', tab: th('t1') }, { t: 'open', tab: blank() }])
  const s = run([{ t: 'replace', id: 'new:n1', tab: th('t1') }], s0)
  assert.deepEqual(s.tabs.map((t) => t.id), ['thread:t1'])
  assert.equal(s.focus, 'thread:t1')
  assert.deepEqual(run([{ t: 'replace', id: 'new:zzz', tab: th('t5') }], s0).tabs.map((t) => t.id), ['thread:t1', 'new:n1', 'thread:t5'])
})
