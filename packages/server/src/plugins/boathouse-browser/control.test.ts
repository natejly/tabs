import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { OWNER_HOLD_MS } from '@boathouse/protocol'
import { blocks, claim, claimedTabs, controlFor, epochOf, handBack, heldTabs, holds, ownerInput, release, softHeld, take, tabKey } from './control.js'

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

test('soft hold: owner input holds the tab for OWNER_HOLD_MS after the last input, per tab and per Bot, and never counts as an explicit hold', () => {
  const ctx = mk(); let now = 1000; controlFor(ctx).now = () => now
  assert.equal(softHeld(ctx, 'bot', 't1'), false)
  ownerInput(ctx, 'bot', 't1')
  assert.equal(softHeld(ctx, 'bot', 't1'), true)
  assert.equal(softHeld(ctx, 'bot', 't2'), false, 'other tabs of the Bot are free')
  assert.equal(softHeld(ctx, 'other', 't1'), false, 'other Bots are free')
  assert.equal(softHeld(ctx, 'bot'), false, 'no tab, no soft hold')
  assert.equal(holds(ctx, 'bot', 't1'), false, 'not Take over')
  assert.equal(blocks(ctx, 'bot', 't1'), false, 'reads stay allowed: blocks() is only the explicit hold and handoff')
  assert.deepEqual(heldTabs(ctx, 'bot'), [])
  now += OWNER_HOLD_MS - 1; ownerInput(ctx, 'bot', 't1') // more input extends it
  now += OWNER_HOLD_MS - 1
  assert.equal(softHeld(ctx, 'bot', 't1'), true)
  now += 1
  assert.equal(softHeld(ctx, 'bot', 't1'), false)
})

test('soft hold: taking and dropping it each bump the tab epoch (stale refs die), repeated input does not', () => {
  const ctx = mk(); let now = 1000; controlFor(ctx).now = () => now
  const e0 = epochOf(ctx, 'bot', 't1')
  ownerInput(ctx, 'bot', 't1')
  const e1 = epochOf(ctx, 'bot', 't1')
  assert.ok(e1 > e0)
  now += 100; ownerInput(ctx, 'bot', 't1')
  assert.equal(epochOf(ctx, 'bot', 't1'), e1)
  now += OWNER_HOLD_MS
  const e2 = epochOf(ctx, 'bot', 't1') // asking settles the expiry
  assert.ok(e2 > e1)
  assert.equal(epochOf(ctx, 'bot', 't1'), e2, 'dropping bumps once')
  ownerInput(ctx, 'bot', 't1') // taking again bumps again
  assert.equal(epochOf(ctx, 'bot', 't1'), e2 + 1)
  now += OWNER_HOLD_MS * 3 // input after an expiry nobody asked about: the stale drop is counted before the new take
  ownerInput(ctx, 'bot', 't1')
  assert.equal(epochOf(ctx, 'bot', 't1'), e2 + 3)
})

test('soft hold: Take over, Done and handoff leave it alone and vice versa; Done does not clear it', () => {
  const ctx = mk(); const now = 1000; controlFor(ctx).now = () => now
  ownerInput(ctx, 'bot', 't1')
  take(ctx, 'bot', 't1'); handBack(ctx, 'bot', undefined, 't1')
  assert.equal(softHeld(ctx, 'bot', 't1'), true, 'only time ends it')
  take(ctx, 'bot', 't2')
  assert.equal(softHeld(ctx, 'bot', 't2'), false)
})
