import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findOpen, inFront, itemOfOpen, pickSessionTab, placeFor, sessionTabs } from '../renderer/src/plugins/showtab/plan'

const o = { agentId: 'b1', kind: 'codeview' as const, ref: 'diff:s1', title: 'Diff · Fix login' }
test('only known shapes become a tab', () => {
  assert.deepEqual(itemOfOpen(o), { kind: 'codeview', ref: 'diff:s1', botId: 'b1', title: 'Diff · Fix login' })
  assert.equal(itemOfOpen({ ...o, kind: 'web' as never, ref: 'https://x.test' }), null, 'websites go through the browser and its own rules')
  assert.equal(itemOfOpen({ ...o, kind: 'pane', ref: 'Context' }), null)
  assert.equal(itemOfOpen({ ...o, kind: 'file', ref: 'file:f1' }), null, 'a file tab needs its payload')
  assert.equal(itemOfOpen({ ...o, ref: '' }), null)
})
test('a tab comes to the front only for the Bot on screen, and never over typing in another tab', () => {
  assert.equal(inFront({ mine: true, chatView: true, typingInStage: false }), true)
  for (const x of [{ mine: false }, { chatView: false }, { typingInStage: true }]) assert.equal(inFront({ mine: true, chatView: true, typingInStage: false, ...x }), false)
})
test('switching finds an open tab by title or address, the last used first, in that Bot\'s strip only', () => {
  const it = (id: string, title: string, url = '', botId = 'b1') => ({ id, title, url, botId })
  const items = [it('1', 'Plan notes'), it('2', 'Pull requests', 'https://github.com/a/b/pulls'), it('3', 'Plan draft'), it('4', 'Secret plan', '', 'b2')]
  const f = (w: string) => findOpen(items, 'b1', w, ['3', '1'], (i) => i.url)?.id
  assert.equal(f('plan'), '3'); assert.equal(f('plan notes'), '1'); assert.equal(f('GitHub pulls'), '2')
  assert.equal(f('secret'), undefined); assert.equal(f('  '), undefined)
})

test('a session reaches the tabs it opened and those beside it, never the owner\'s others or its own tab', () => {
  const it = (id: string, kind: string, ref: string, title = id) => ({ id, kind, ref, botId: 'b1', title })
  const items = [it('own', 'code', 's1'), it('w', 'web', 'r1', 'Dashboard'), it('mail', 'web', 'r2', 'Mail'), it('diff', 'codeview', 'diff:s1'), it('beside', 'file', 'file:f')]
  const st = { items, split: { ids: ['own', 'beside'] } }
  assert.deepEqual(sessionTabs(st, 's1', new Set(['w', 'own'])).map((i) => i.id), ['w', 'beside'])
  assert.deepEqual(sessionTabs({ items, split: { ids: ['mail', 'diff'] } }, 's1', new Set()).map((i) => i.id), [])
  const mine = sessionTabs(st, 's1', new Set(['w']))
  assert.equal(pickSessionTab(mine, 'w', [], () => '')?.id, 'w')
  assert.equal(pickSessionTab(mine, 'dashb', [], () => '')?.id, 'w')
  assert.equal(pickSessionTab(mine, 'mail', [], () => ''), undefined)
  const b = it('browser:b1:https://a.test/p?t=1', 'browser', 'https://a.test/p?t=1', 'Browser')
  assert.equal(pickSessionTab([b], 'browser:b1:https://a.test/p', [], (i) => i.ref)?.id, b.id, 'the id list gave has no query')
})

test('a session\'s tab goes beside it only while it is on screen and the keyboard is safe', () => {
  const at = { mine: true, chatView: true, hasTab: true, onScreen: true, roomBeside: true, typing: false }
  assert.equal(placeFor(at), 'beside')
  assert.equal(placeFor({ ...at, hasTab: false, onScreen: false }), 'front')
  for (const x of [{ mine: false }, { chatView: false }, { onScreen: false }, { roomBeside: false }, { typing: true }]) assert.equal(placeFor({ ...at, ...x }), 'back')
})
