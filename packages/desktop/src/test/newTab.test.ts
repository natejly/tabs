import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newTabChoices } from '../renderer/src/lib/newTab'
import type { OBot, Source } from '../renderer/src/lib/omnibox'
import { wbInit, wbReducer, type OpenTab, type WbAction, type WbState } from '../renderer/src/lib/workbench'

const NOW = 1_000_000_000_000, DAY = 86_400_000
const bots: OBot[] = [{ id: 'k', name: 'Kite', status: 'idle' }, { id: 'h', name: 'Hex', status: 'working' }]
const src: Source = {
  bots, focusBot: bots[0], now: NOW, browser: true,
  threads: [{ id: 't1', botId: 'k', title: 'Plan the Lisbon trip', lastActivityAt: NOW - 3_600_000 }, { id: 't2', botId: 'k', title: 'New thread', lastActivityAt: NOW }],
  items: [
    { kind: 'file', item: { type: 'file', id: 'f1', title: 'notes.md' }, botId: 'k', updatedAt: NOW - DAY },
    { kind: 'canvas', item: { type: 'canvas', id: 'c1', title: 'Venue shortlist' }, botId: 'k', updatedAt: NOW - DAY },
  ],
}
const run = (acts: WbAction[], s: WbState = wbInit): WbState => acts.reduce(wbReducer, s)
const th = (ref: string, botId = 'k'): OpenTab => ({ kind: 'thread', ref, botId, title: ref })
const blank = (ref = 'n1', botId = 'k'): OpenTab => ({ kind: 'new', ref, botId, title: 'New tab' })

test('empty query: Bots first, then browser, files, canvases, recent threads, Library', () => {
  const c = newTabChoices('', src)
  assert.deepEqual(c.map((x) => x.section), ['bot', 'bot', 'browser', 'file', 'canvas', 'thread', 'library'])
  assert.deepEqual(c.filter((x) => x.section === 'bot').map((x) => x.act), [{ do: 'thread', botId: 'k', message: undefined }, { do: 'thread', botId: 'h', message: undefined }])
  assert.equal(c.find((x) => x.section === 'browser')!.act.do, 'open')
  assert.equal(c.filter((x) => x.section === 'thread').length, 1) // an untitled "New thread" is noise
  assert.equal(newTabChoices('', { ...src, browser: false }).some((x) => x.section === 'browser'), false)
})

test('typing filters with the ⌘N matcher; no ask or new-thread rows', () => {
  assert.deepEqual(newTabChoices('hex', src).map((x) => [x.section, x.label]), [['bot', 'Hex']])
  assert.ok(newTabChoices('lisbon', src).every((x) => x.section === 'thread'))
  assert.equal(newTabChoices('zzzz nothing', src).length, 0)
  const links = newTabChoices('localhost:3000', src)
  assert.equal(links[0]!.section, 'link')
  assert.deepEqual((links[0]!.act as { tab: OpenTab }).tab.kind, 'preview')
  assert.deepEqual(newTabChoices('example.com', src).map((x) => x.act.do), ['open', 'external']) // the Bot's browser, then the owner's
  assert.deepEqual(newTabChoices('@hex plan lunch', src)[0]!.act, { do: 'thread', botId: 'h', message: 'plan lunch' })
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

test('Browser tab: the Browser row and typed addresses or words open a web tab first, Bot browser and external below', () => {
  const w: Source = { ...src, web: true }
  const empty = newTabChoices('', w)
  assert.deepEqual(empty.filter((x) => x.section === 'browser').map((x) => [x.label, x.act.do]), [['Browser', 'web'], ["Kite's browser", 'open']])
  assert.deepEqual(empty.find((x) => x.label === 'Browser')!.act, { do: 'web', botId: 'k' }) // blank start
  const url = newTabChoices('example.com', w)
  assert.deepEqual(url.map((x) => x.act.do), ['web', 'open', 'external'])
  assert.deepEqual(url[0]!.act, { do: 'web', botId: 'k', url: 'https://example.com/' })
  const words = newTabChoices('best pizza near me', w)
  assert.deepEqual(words.at(-1)!.act, { do: 'web', botId: 'k', url: 'https://duckduckgo.com/?q=best%20pizza%20near%20me' })
  assert.equal(newTabChoices('hex', w).at(-1)!.act.do, 'web') // a Bot match stays first
  assert.equal(newTabChoices('hex', w)[0]!.section, 'bot')
  assert.equal(newTabChoices('@hex plan lunch', w).some((x) => x.act.do === 'web'), false)
  assert.equal(newTabChoices('example.com', src).some((x) => x.act.do === 'web'), false) // kind not registered
})
