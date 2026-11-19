import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bannerText, bannerVisible, pending, without, type RecoveryItem } from '../renderer/src/lib/recovery'

const it = (id: string, status: RecoveryItem['status'] = 'interrupted'): RecoveryItem => ({ id, kind: 'turn', title: id, interruptedAt: 1, status })

test('banner hides on empty list, non-pending items, or Later', () => {
  assert.equal(bannerVisible([], false), false)
  assert.equal(bannerVisible([it('a', 'resumed'), it('b', 'dismissed')], false), false)
  assert.equal(bannerVisible([it('a')], false), true)
  assert.equal(bannerVisible([it('a')], true), false)
})

test('acted-on rows leave the list; failures stay', () => {
  const l = [it('a'), it('b'), it('c', 'running')]
  assert.deepEqual(without(l, ['a']).map((i) => i.id), ['b', 'c'])
  assert.deepEqual(pending(l).map((i) => i.id), ['a', 'b'])
  assert.equal(bannerText(1), '1 item was interrupted.')
  assert.equal(bannerText(3), '3 items were interrupted.')
})
