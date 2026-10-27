import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_TABS, panelInit, panelReducer as r, panelsReducer, rightInit, rightReducer as rr, paneWasOpenAfterReveal, restorePaneTab, sideReveal, sideView, tabKey, type PanelItem, type PanelState } from '../renderer/src/lib/panel'

const it = (id: string, version?: number, type: PanelItem['type'] = 'canvas'): PanelItem => ({ type, id, title: id, version })
const ids = (s: PanelState) => s.tabs.map((t) => t.id)

test('side panel stays shut until opened, then shows code, a file, or live activity', () => {
  const file = it('notes', 1, 'file')
  const code = it('sess', 1, 'code')
  assert.equal(sideView(false, [], null), null)
  assert.equal(sideView(false, [file], tabKey(file)), null)
  assert.equal(sideView(true, [], null), 'live')
  assert.equal(sideView(true, [file], tabKey(file)), 'file')
  assert.equal(sideView(true, [code, file], tabKey(code)), 'code')
  assert.equal(sideView(true, [code, file], tabKey(file)), 'file')
})

test('closing a file that covered the Bot panel returns to that tab, not the live tool view', () => {
  assert.equal(restorePaneTab(true, 'Library'), 'Library')
  assert.equal(restorePaneTab(true, null), 'Library')
  assert.equal(restorePaneTab(false, 'Library'), null)
})

test('side viewer opens when a tab is added or replaced, not on the first snapshot or a close', () => {
  const none = { n: 0, active: null }
  const one = { n: 1, active: 'meeting:m' }
  const notes = { n: 1, active: 'file:notes' }
  assert.equal(sideReveal(none, one, true), false)
  assert.equal(sideReveal(none, one, false), true)
  assert.equal(sideReveal(one, notes, false), true)
  assert.equal(sideReveal(one, { n: 0, active: null }, false), false)
  assert.equal(sideReveal(one, one, false), false)
})

test('artifact on empty state opens and activates', () => {
  const s = r(panelInit, { t: 'artifact', item: it('a', 1) })
  assert.deepEqual(ids(s), ['a'])
  assert.equal(s.active, 'canvas:a')
})

test('closing the last tab suppresses artifact until ownerMessage', () => {
  let s = r(r(panelInit, { t: 'artifact', item: it('a', 1) }), { t: 'close', id: 'canvas:a' })
  assert.equal(s.suppressed, true)
  assert.equal(s.active, null)
  s = r(s, { t: 'artifact', item: it('a', 2) })
  assert.equal(s.tabs.length, 0)
  s = r(r(s, { t: 'ownerMessage' }), { t: 'artifact', item: it('a', 2) })
  assert.deepEqual(ids(s), ['a'])
})

test('open while suppressed opens and clears suppressed', () => {
  const s = r(r(r(panelInit, { t: 'artifact', item: it('a') }), { t: 'close' }), { t: 'open', item: it('b') })
  assert.deepEqual(ids(s), ['b'])
  assert.equal(s.suppressed, false)
})

test('6th item drops the oldest non-active tab', () => {
  let s = panelInit
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) s = r(s, { t: 'open', item: it(n) })
  assert.equal(s.tabs.length, MAX_TABS)
  assert.deepEqual(ids(s), ['b', 'c', 'd', 'e', 'f'])
  assert.equal(s.active, 'canvas:f')
  // oldest is active: next oldest goes
  s = r(r(s, { t: 'open', item: it('b') }), { t: 'open', item: it('g') })
  assert.deepEqual(ids(s), ['b', 'd', 'e', 'f', 'g'])
})

test('updated bumps version on matching tab only', () => {
  let s = r(r(panelInit, { t: 'open', item: it('a', 1) }), { t: 'open', item: it('b', 1) })
  s = r(s, { t: 'updated', id: 'a', version: 4 })
  assert.deepEqual(s.tabs.map((t) => t.version), [4, 1])
  assert.equal(r(s, { t: 'updated', id: 'zzz', version: 9 }), s)
})

test('deleted removes the tab; active falls back to previous or null', () => {
  let s = ['a', 'b', 'c'].reduce((x, n) => r(x, { t: 'open', item: it(n) }), panelInit)
  s = r(s, { t: 'deleted', id: 'c' })
  assert.equal(s.active, 'canvas:b')
  s = r(r(s, { t: 'deleted', id: 'b' }), { t: 'deleted', id: 'a' })
  assert.equal(s.active, null)
  assert.equal(s.tabs.length, 0)
})

test('artifact for open item focuses and updates version without duplicating', () => {
  let s = r(r(panelInit, { t: 'open', item: it('a', 1) }), { t: 'open', item: it('b', 1) })
  s = r(s, { t: 'artifact', item: it('a', 3) })
  assert.deepEqual(ids(s), ['a', 'b'])
  assert.equal(s.active, 'canvas:a')
  assert.equal(s.tabs[0]!.version, 3)
})

test('panelsReducer keeps per-Bot state; broadcast hits every Bot', () => {
  let s = panelsReducer({}, { agentId: 'x', a: { t: 'open', item: it('a', 1) } })
  s = panelsReducer(s, { agentId: 'y', a: { t: 'open', item: it('b', 1) } })
  assert.deepEqual(ids(s.x!), ['a'])
  assert.deepEqual(ids(s.y!), ['b'])
  s = panelsReducer(s, { a: { t: 'updated', id: 'a', version: 4 } })
  assert.equal(s.x!.tabs[0]!.version, 4)
  assert.equal(s.y, panelsReducer(s, { a: { t: 'updated', id: 'a', version: 4 } }).y)
  s = panelsReducer(s, { a: { t: 'deleted', id: 'b' } })
  assert.deepEqual(ids(s.y!), [])
  assert.deepEqual(ids(s.x!), ['a'])
})

test('seen records the version the owner is looking at and survives live updates', () => {
  let s = r(panelInit, { t: 'artifact', item: it('a', 1, 'file') })
  s = r(r(s, { t: 'seen', id: 'a', version: 1 }), { t: 'updated', id: 'a', version: 2 })
  assert.deepEqual([s.tabs[0]!.version, s.tabs[0]!.seen], [2, 1])
  assert.equal(r(s, { t: 'seen', id: 'a' }).tabs[0]!.seen, undefined)
})

test('the Bot panel being open is remembered across Bot edits while a viewer shows', () => {
  assert.equal(paneWasOpenAfterReveal(true, false, false), true)
  assert.equal(paneWasOpenAfterReveal(false, true, true), true)
  assert.equal(paneWasOpenAfterReveal(false, false, false), false)
  assert.equal(paneWasOpenAfterReveal(false, true, false), false)
  assert.equal(restorePaneTab(paneWasOpenAfterReveal(false, true, true), 'Details'), 'Details')
})

test('live view opening over the Bot panel, then a canvas, still restores the panel tab on close', () => {
  // pane open → show-side flips pane closed + side open (recorded as paneBeforeSide) → canvas tab reveal
  const was = paneWasOpenAfterReveal(false, true, true)
  assert.equal(restorePaneTab(was, 'Details'), 'Details')
  // a live view the owner opened with the pane already closed never restores a pane
  assert.equal(restorePaneTab(paneWasOpenAfterReveal(false, true, false), 'Details'), null)
})

test('right side: one panel, one view; toggle/open/show/close', () => {
  let s = rr(rightInit, { t: 'toggle' })
  assert.deepEqual(s, { open: true, view: 'pane', req: null })
  s = rr(s, { t: 'openPane', req: { tab: 'Details' } })
  assert.deepEqual(s, { open: true, view: 'pane', req: { tab: 'Details', n: 1 } })
  s = rr(s, { t: 'toggle' }) // toggling clears the request and the counter
  assert.deepEqual(s, { open: false, view: 'pane', req: null })
  s = rr(rr(s, { t: 'openPane', req: { tab: 'Library' } }), { t: 'showSide' })
  assert.deepEqual(s, { open: true, view: 'side', req: { tab: 'Library', n: 1 } })
  const over = rr(s, { t: 'openPane', req: { tab: 'Details' } }) // composer /details over a viewer switches the view
  assert.deepEqual(over, { open: true, view: 'pane', req: { tab: 'Details', n: 2 } })
  assert.equal(rr(over, { t: 'closeSide' }), over) // not the side view: no-op
  assert.deepEqual(rr(over, { t: 'closePane' }), { open: false, view: 'pane', req: over.req })
  assert.deepEqual(rr(s, { t: 'closeSide' }), { open: false, view: 'side', req: s.req })
  assert.deepEqual(rr(rr(s, { t: 'toggle' }), { t: 'toggle' }), { open: true, view: 'side', req: null }) // toggle keeps the view
  assert.deepEqual(rr({ open: false, view: 'side', req: null }, { t: 'toggle', pane: true }), { open: true, view: 'pane', req: null }) // no viewer tabs: toggle opens the Bot pane
  for (const a of [{ t: 'toggle' }, { t: 'showSide' }, { t: 'closeSide' }, { t: 'closePane' }, { t: 'openPane', req: { tab: 'Details' } }] as const) assert.ok(['side', 'pane'].includes(rr(s, a).view))
})
