import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { blocks, claim, claimedTabs, controlFor, handBack, heldTabs, holds, release, take, tabKey } from './control.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
const mk = () => { const m = makeCtx(new FakeClaude([])); cleanups.push(m.cleanup); return m.ctx }

test('a hold is per tab: holding one tab leaves the Bot free on its others', () => {
  const ctx = mk()
  take(ctx, 'bot', 't1')
  assert.equal(holds(ctx, 'bot', 't1'), true)
  assert.equal(blocks(ctx, 'bot', 't1'), true)
  assert.equal(blocks(ctx, 'bot', 't2'), false)
  assert.equal(blocks(ctx, 'bot'), false) // opening or listing tabs touches no held tab
  assert.deepEqual(heldTabs(ctx, 'bot'), ['t1'])
  assert.equal(handBack(ctx, 'bot', undefined, 't2'), false, 'handing back a tab that is not held does nothing')
  assert.equal(handBack(ctx, 'bot', undefined, 't1'), true)
  assert.deepEqual(heldTabs(ctx, 'bot'), [])
  assert.equal(blocks(ctx, 'bot', 't2'), false)
})

test('a hold with no tab known blocks every tab of that Bot, and a handback with no tab releases it', () => {
  const ctx = mk()
  take(ctx, 'bot')
  assert.equal(blocks(ctx, 'bot', 't9'), true)
  assert.equal(handBack(ctx, 'bot'), true)
})

test('two Bots never hold or claim the same tab key', () => {
  const ctx = mk()
  take(ctx, 'a', 't1')
  assert.equal(blocks(ctx, 'b', 't1'), false, 'keys include the Bot')
  assert.notEqual(tabKey('a', 't1'), tabKey('b', 't1'))
  assert.equal(claim(ctx, 'a', 't1'), true)
  assert.equal(claim(ctx, 'a', 't1'), true)
  assert.equal(claim(ctx, 'b', 't1'), false, 'the first Bot owns the tab')
  assert.deepEqual(claimedTabs(ctx, 'a'), ['t1'])
  release(ctx, 't1')
  assert.equal(claim(ctx, 'b', 't1'), true)
})

test('a waiting handoff pauses only its tab and handBack on that tab settles it', async () => {
  const ctx = mk()
  const c = controlFor(ctx)
  const wait = c.waitHandoff(tabKey('bot', 't1'), new AbortController().signal)
  assert.equal(blocks(ctx, 'bot', 't1'), true)
  assert.equal(blocks(ctx, 'bot', 't2'), false)
  assert.equal(handBack(ctx, 'bot', 'logged in', 't1'), true)
  assert.deepEqual(await wait, { kind: 'handback', note: 'logged in' })
})
