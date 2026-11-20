import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadLayouts, parseLayouts, putLayout, readLayout, saveLayouts, stringifyLayouts, type BotLayout } from '../renderer/src/lib/botLayout'
import { stageInit, stageReducer, RATIO_MAX, type StageState } from '../renderer/src/lib/stage'

const L: BotLayout = { shown: true, full: true, ratio: 0.5, half: 0.4, drawer: true, expanded: true, side: 500 }

test('layouts round-trip, and only the current version is read', () => {
  assert.deepEqual(parseLayouts(stringifyLayouts({ a: L })), { a: L })
  assert.deepEqual(parseLayouts(JSON.stringify({ v: 2, bots: { a: L } })), {})
  for (const bad of [null, '', '{', '[]', '{"v":1}', '{"v":1,"bots":5}']) assert.deepEqual(parseLayouts(bad), {})
})

test('a bad entry is dropped and bad fields take defaults and clamps', () => {
  assert.equal(readLayout(null), null)
  assert.equal(readLayout({ full: true }), null) // no `shown`
  const m = parseLayouts(JSON.stringify({ v: 1, bots: { a: { shown: true, ratio: 9, half: 'x', side: -3, expanded: 'yes' }, b: 7 } }))
  assert.deepEqual(Object.keys(m), ['a'])
  assert.equal(m.a!.ratio, RATIO_MAX); assert.equal(m.a!.side, null); assert.equal(m.a!.expanded, false); assert.equal(m.a!.full, false)
})

test('putLayout sets one entry and drops owners that are gone (nothing known yet: keeps all)', () => {
  const m = { a: L, gone: L }
  assert.deepEqual(Object.keys(putLayout(m, 'b', L, new Set(['a', 'b']))).sort(), ['a', 'b'])
  assert.deepEqual(Object.keys(putLayout(m, 'b', L, new Set())).sort(), ['a', 'b', 'gone'])
  assert.equal(putLayout({ a: L }, 'a', { ...L, shown: false }, new Set()).a!.shown, false)
})

test('storage: a throwing store is an empty record, a save is read back', () => {
  const bad = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
  assert.deepEqual(loadLayouts(bad), {}); saveLayouts({ a: L }, bad)
  const mem = new Map<string, string>(); const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  saveLayouts({ a: L }, st); assert.deepEqual(loadLayouts(st), { a: L })
})

test('the layout action sets shown, full, ratio and half in one step; nothing to show stays hidden', () => {
  const s: StageState = { ...stageInit, current: 'x', items: [{ id: 'x', kind: 'file', botId: 'a', ref: 'x', title: '' }], mru: ['x'] }
  const on = stageReducer(s, { t: 'layout', shown: true, full: true, ratio: 0.4, half: 0.3 })
  assert.deepEqual([on.shown, on.full, on.ratio, on.half], [true, true, 0.4, 0.3])
  const off = stageReducer(on, { t: 'layout', shown: false, full: true, ratio: 0.4, half: 0.3 })
  assert.deepEqual([off.shown, off.full], [false, false])
  assert.equal(stageReducer(stageInit, { t: 'layout', shown: true, full: false, ratio: 0.5, half: 0.5 }).shown, false) // no current item
  assert.equal(stageReducer(on, { t: 'layout', shown: true, full: true, ratio: 0.4, half: 0.3 }), on) // unchanged: same object
})
