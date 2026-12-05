import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getPreview, replacePreviews, resetPreviews, setPreview, subscribePreview } from '../renderer/src/lib/previews'

test('previews: an unchanged text is a no-op, a changed one is stored', () => {
  resetPreviews()
  setPreview('a', 'hi')
  assert.equal(getPreview('a'), 'hi')
  setPreview('a', 'hi')
  setPreview('a', 'hi there')
  assert.equal(getPreview('a'), 'hi there')
})

test('previews: replace swaps the snapshot and drops Bots that are gone', () => {
  resetPreviews()
  setPreview('a', '1'); setPreview('b', '2')
  replacePreviews({ a: '1', c: '3' })
  assert.equal(getPreview('a'), '1')
  assert.equal(getPreview('b'), undefined)
  assert.equal(getPreview('c'), '3')
})

test('previews: only the Bot whose text changed wakes, and a no-op update wakes nobody', () => {
  resetPreviews()
  let a = 0, b = 0
  const offA = subscribePreview('a', () => a++), offB = subscribePreview('b', () => b++)
  setPreview('a', 'x'); setPreview('a', 'x'); setPreview('a', 'x')
  assert.deepEqual([a, b], [1, 0])
  replacePreviews({ a: 'x', b: 'y' })
  assert.deepEqual([a, b], [1, 1])
  offA(); offB()
  setPreview('a', 'z')
  assert.deepEqual([a, b], [1, 1])
})
