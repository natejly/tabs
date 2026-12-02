import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createToastDedupe, STABLE_TTL_MS, WORDS_TTL_MS } from '../renderer/src/lib/toastDedupe'

const clock = () => { let t = 1_000_000; return { now: () => t, tick: (ms: number) => { t += ms } } }

test('the same event id with the same words inside the window shows once', () => {
  const c = clock(), d = createToastDedupe(c.now)
  assert.equal(d.admit({ id: 'err-1', words: 'Failed', plain: true }), true)
  c.tick(2000)
  assert.equal(d.admit({ id: 'err-1', words: 'Failed', plain: true }), false)
  c.tick(STABLE_TTL_MS)
  assert.equal(d.admit({ id: 'err-1', words: 'Failed', plain: true }), true, 'a late repeat is a new event')
})

test('different words under one id are an update, and different ids never merge', () => {
  const d = createToastDedupe(clock().now)
  assert.equal(d.admit({ id: 'a', words: 'one', plain: true }), true)
  assert.equal(d.admit({ id: 'a', words: 'two', plain: true }), true)
  assert.equal(d.admit({ id: 'b', words: 'two', plain: true }), true)
})

test('taking a toast down lets the same event show again', () => {
  const d = createToastDedupe(clock().now)
  assert.equal(d.admit({ id: 'connection', words: 'Reconnecting…', plain: true }), true)
  d.forget('connection')
  assert.equal(d.admit({ id: 'connection', words: 'Reconnecting…', plain: true }), true)
})

test('no id: the same plain words inside a short window show once; an Undo or action toast is never merged', () => {
  const c = clock(), d = createToastDedupe(c.now)
  assert.equal(d.admit({ words: 'Copied', plain: true }), true)
  c.tick(WORDS_TTL_MS - 100)
  assert.equal(d.admit({ words: 'Copied', plain: true }), false)
  c.tick(WORDS_TTL_MS)
  assert.equal(d.admit({ words: 'Copied', plain: true }), true)
  assert.equal(d.admit({ words: 'Deleted Untitled', plain: false }), true)
  assert.equal(d.admit({ words: 'Deleted Untitled', plain: false }), true)
})
