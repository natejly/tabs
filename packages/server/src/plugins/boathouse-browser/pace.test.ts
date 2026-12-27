import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { noteCheck, noteClear, pace, resting } from './pace.js'
import { settledWall, type Wall } from './wall.js'

const T0 = 1_800_000_000_000
const MIN = 60_000

test('a site that showed a bot check rests, longer each time in a row, and the whole site rests, not just the page', () => {
  const ctx = {} as Ctx, turn = { source: 'user' }
  assert.equal(resting(ctx, 'https://shop.example.com/a', turn, T0), undefined)
  noteCheck(ctx, 'https://www.example.com/x', turn, T0)
  assert.match(resting(ctx, 'https://shop.example.com/a', turn, T0 + MIN)!, /^example\.com showed a bot check, so it is left alone for another 14 min.*web_search/)
  assert.equal(resting(ctx, 'https://other.example.org/', turn, T0 + MIN), undefined)
  assert.equal(resting(ctx, 'https://example.com/', turn, T0 + 16 * MIN), undefined, '15 minutes later it may be tried again')
  noteCheck(ctx, 'https://example.com/', turn, T0 + 16 * MIN)
  assert.match(resting(ctx, 'https://example.com/', turn, T0 + 17 * MIN)!, /another 29 min/)
})

test('reading the same check twice is one check', () => {
  const ctx = {} as Ctx, turn = { source: 'user' }
  noteCheck(ctx, 'https://example.com/', turn, T0); noteCheck(ctx, 'https://example.com/', turn, T0 + MIN)
  assert.match(resting(ctx, 'https://example.com/', turn, T0 + MIN)!, /another 14 min/)
})

test('a new message from the owner may try again; the same turn and unattended work may not; passing the check ends the rest', () => {
  const ctx = {} as Ctx, turn = { source: 'user' }
  noteCheck(ctx, 'https://example.com/', turn, T0)
  assert.ok(resting(ctx, 'https://example.com/', turn, T0 + MIN))
  assert.equal(resting(ctx, 'https://example.com/', { source: 'user' }, T0 + MIN), undefined)
  assert.ok(resting(ctx, 'https://example.com/', { source: 'routine' }, T0 + MIN))
  noteClear(ctx, 'https://example.com/')
  assert.equal(resting(ctx, 'https://example.com/', turn, T0 + MIN), undefined)
})

test('page loads on one site are spaced out across Bots; other sites do not wait', async () => {
  const ctx = {} as Ctx, at = Date.now()
  await pace(ctx, 'https://a.example.com/')
  await pace(ctx, 'https://example.org/')
  assert.ok(Date.now() - at < 500)
  await pace(ctx, 'https://b.example.com/')
  assert.ok(Date.now() - at >= 1400, `waited ${Date.now() - at} ms`)
})

test('a check that passes by itself is not reported; one that stays is, after the wait', async () => {
  const seq: Wall[] = ['captcha', 'captcha', null]
  let naps = 0
  const sleep = async () => { naps++ }
  assert.equal(await settledWall(async () => seq.shift() ?? null, { sleep }), null)
  assert.equal(naps, 2)
  naps = 0
  assert.equal(await settledWall(async () => 'captcha', { sleep }), 'captcha')
  assert.equal(naps, 12)
  naps = 0
  assert.equal(await settledWall(async () => 'login', { sleep }), 'login')
  assert.equal(naps, 0, 'a sign-in does not go away on its own')
})
