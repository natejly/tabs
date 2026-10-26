import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearPaneState, loadPaneState, rightPaneMax, sanitize, savePaneState } from '../renderer/src/lib/paneState'

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

test('paneState: round-trips per id', () => {
  const st = mem()
  const s = { tab: 'Library', doc: { type: 'file' as const, id: 'f1', title: 'a.md', version: 3, kind: 'md' }, full: true, scroll: 120, open: ['x', 'x/y'] }
  savePaneState('a', s, st)
  assert.deepEqual(loadPaneState('a', st), s)
  assert.deepEqual(loadPaneState('b', st), {})
  clearPaneState('a', st)
  assert.deepEqual(loadPaneState('a', st), {})
})

test('paneState: sanitises junk and survives bad JSON / throwing storage', () => {
  assert.deepEqual(sanitize({ tab: 5, doc: { type: 'meeting', id: 'm' }, full: true, scroll: -1, open: ['a', 2] }), { open: ['a'] })
  const st = mem(); st.m.set('boathouse.pane:a', '{nope')
  assert.deepEqual(loadPaneState('a', st), {})
  const bad = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') }, removeItem: () => { throw new Error('x') } }
  assert.deepEqual(loadPaneState('a', bad), {})
  savePaneState('a', { tab: 'Details' }, bad); clearPaneState('a', bad)
})

test('paneState: right pane width is kept per id and the max leaves a 360 px chat column', () => {
  const st = mem()
  savePaneState('a', { w: 812.4 }, st)
  assert.equal(loadPaneState('a', st).w, 812)
  assert.equal(loadPaneState('b', st).w, undefined)
  assert.equal(sanitize({ w: -5 }).w, undefined)
  assert.equal(rightPaneMax(1400), 1040)
  assert.equal(rightPaneMax(500), 260)
})
