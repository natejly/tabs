import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserTabFor, createPeekHub, throttle } from '../renderer/src/lib/browserPeek'

test('hub: one connection per Bot, closed with the last subscriber', () => {
  let opened = 0, closed = 0
  const hub = createPeekHub(() => { opened++; return () => { closed++ } })
  const a = hub.subscribe('b1', () => {}), b = hub.subscribe('b1', () => {})
  assert.equal(opened, 1)
  a(); a()
  assert.equal(closed, 0)
  b()
  assert.equal(closed, 1)
  assert.equal(hub.open('b1'), false)
  hub.subscribe('b1', () => {})
  assert.equal(opened, 2)
})

test('hub: fans messages out to every subscriber', () => {
  let push: (m: never) => void = () => {}
  const hub = createPeekHub((_, on) => { push = on as never; return () => {} })
  const got: unknown[] = []
  hub.subscribe('b', (m) => got.push(m)); hub.subscribe('b', (m) => got.push(m))
  push({ t: 'frame' } as never)
  assert.equal(got.length, 2)
})

test('throttle: leading call, then only the latest per window; cancel drops it', async () => {
  const seen: number[] = []
  const f = throttle<number>(30, (v) => seen.push(v))
  f(1); f(2); f(3)
  assert.deepEqual(seen, [1])
  await new Promise((r) => setTimeout(r, 60))
  assert.deepEqual(seen, [1, 3])
  await new Promise((r) => setTimeout(r, 40))
  f(4); f(5); f.cancel()
  await new Promise((r) => setTimeout(r, 80))
  assert.deepEqual(seen, [1, 3, 4])
})

test('browserTabFor: botweb first (focused, else last), then browser, else open one', () => {
  const t = (id: string, kind: string, botId = 'b') => ({ id, kind, botId, ref: id })
  assert.deepEqual(browserTabFor([t('w1', 'botweb'), t('w2', 'botweb')], 'b', 'w1'), { id: 'w1' })
  assert.deepEqual(browserTabFor([t('w1', 'botweb'), t('w2', 'botweb'), t('x', 'browser')], 'b', null), { id: 'w2' })
  assert.deepEqual(browserTabFor([t('x', 'browser'), t('o', 'botweb', 'other')], 'b', null), { id: 'x' })
  assert.deepEqual(browserTabFor([t('o', 'botweb', 'other')], 'b', null), { open: { kind: 'browser', ref: 'b', botId: 'b', title: 'Browser' } })
})
