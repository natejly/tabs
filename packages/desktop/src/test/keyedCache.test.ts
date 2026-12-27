import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyedCache } from '../renderer/src/lib/keyedCache'

test('hit, miss and overwrite', () => {
  const c = keyedCache<number>({ max: 3 })
  assert.equal(c.get('a'), undefined)
  c.set('a', 1); c.set('a', 2)
  assert.equal(c.get('a'), 2)
  assert.equal(c.size, 1)
})

test('the bound drops the least recently used, and a read counts as use', () => {
  const c = keyedCache<number>({ max: 2 })
  c.set('a', 1); c.set('b', 2)
  c.get('a') // a is now newer than b
  c.set('c', 3)
  assert.equal(c.get('b'), undefined)
  assert.equal(c.get('a'), 1)
  assert.equal(c.get('c'), 3)
  assert.equal(c.size, 2)
})

test('a value past its ttl is not served', () => {
  let t = 0
  const c = keyedCache<string>({ max: 5, ttlMs: 100, now: () => t })
  c.set('a', 'x')
  t = 99; assert.equal(c.get('a'), 'x')
  t = 250; assert.equal(c.get('a'), undefined)
  assert.equal(c.size, 0)
})

test('invalidate one key, a group, or all', () => {
  const c = keyedCache<number>({ max: 9 })
  c.set('s1', 1); c.set('s1:x', 2); c.set('s2', 3)
  c.delete('s2'); assert.equal(c.get('s2'), undefined)
  c.deleteWhere((k) => k.startsWith('s1')); assert.equal(c.size, 0)
  c.set('a', 1); c.clear(); assert.equal(c.size, 0)
})
