import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { REPLAY_MAX, subscribeEvents } from './eventstream.js'
import { addEvent } from './store.js'

const note = (i: number) => ({ kind: 'note' as const, text: `n${i}` })

test('after=N replays N+1..M then live, with a write landing mid-replay and no gap or duplicate', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    for (let i = 1; i <= 5; i++) addEvent(ctx, 's1', note(i))
    const got: number[] = []
    let wrote = false
    const off = subscribeEvents(ctx, 's1', 2, (e) => {
      got.push(e.seq)
      if (!wrote) { wrote = true; addEvent(ctx, 's1', note(6)); addEvent(ctx, 's2', note(99)) } // concurrent writes while replaying
    }, () => assert.fail('no snapshot expected'))
    addEvent(ctx, 's1', note(7))
    off()
    addEvent(ctx, 's1', note(8))
    assert.deepEqual(got, [3, 4, 5, 6, 7])
  } finally { cleanup() }
})

test('a gap bigger than REPLAY_MAX sends a snapshot hint and then only live events', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    for (let i = 1; i <= REPLAY_MAX + 5; i++) addEvent(ctx, 's1', note(i))
    const got: number[] = []
    let snap = -1
    const off = subscribeEvents(ctx, 's1', 0, (e) => got.push(e.seq), (s) => { snap = s })
    addEvent(ctx, 's1', note(0))
    off()
    assert.equal(snap, REPLAY_MAX + 5)
    assert.deepEqual(got, [REPLAY_MAX + 6])
  } finally { cleanup() }
})
