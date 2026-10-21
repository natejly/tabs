import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cachedShare, groupManifest, isOn, slices, switchPatch, targetOf } from '../renderer/src/lib/ctxpanel'

const src = (id: string, tokens: number, cachedTokens = 0) => ({ id, label: id, group: 'plugin' as const, tokens, cachedTokens })

test('slices: sources then free space; shares are of the window', () => {
  const s = slices({ sources: [src('a', 100), src('zero', 0), src('b', 300)], window: 1000, free: 600 })
  assert.deepEqual(s.map((x) => x.id), ['a', 'b', 'free'])
  assert.deepEqual(s.map((x) => x.pct), [10, 30, 60])
})
test('cachedShare', () => {
  assert.deepEqual(cachedShare([src('a', 100, 100), src('b', 100, 50)]), { cached: 150, total: 200, pct: 75 })
  assert.equal(cachedShare(undefined).pct, 0)
})
test('targetOf: files and canvases open beside, memory goes to Details, searches go nowhere', () => {
  const it = (kind: string) => ({ kind, id: '1', label: 'L', how: 'opened' as const })
  assert.deepEqual(targetOf(it('canvas')), { t: 'beside', item: { type: 'canvas', id: '1', title: 'L' } })
  assert.equal(targetOf(it('file'))!.t, 'beside')
  assert.deepEqual(targetOf(it('memory')), { t: 'tab', tab: 'Details' })
  assert.deepEqual(targetOf(it('tool')), { t: 'go', to: 'settings:plugins' })
  assert.equal(targetOf(it('search')), null)
})
test('groupManifest: injected first, empty groups dropped', () => {
  const m = [{ kind: 'file', id: 'a', label: 'a', how: 'opened' as const }, { kind: 'memory', id: 'b', label: 'b', how: 'injected' as const }]
  assert.deepEqual(groupManifest(m).map((g) => g.how), ['injected', 'opened'])
  assert.deepEqual(groupManifest([m[0]!]).map((g) => g.how), ['opened'])
})
test('scope switches: off sets 0 for this chat, on removes the override', () => {
  assert.deepEqual(switchPatch('ownWakeLines', false), { ownWakeLines: 0 })
  assert.deepEqual(switchPatch('ownWakeLines', true), { ownWakeLines: null })
  assert.equal(isOn({ ownWakeLines: 0 }, 'ownWakeLines'), false)
  assert.equal(isOn({ ownWakeLines: 96 }, 'ownWakeLines'), true)
})
