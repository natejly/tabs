import assert from 'node:assert/strict'
import { test } from 'node:test'
import { queueHandback } from '../renderer/src/lib/talk/handback'
import { nearBottom } from '../renderer/src/lib/talk/scroll'

const open = { speaking: false, busy: false, playing: false }

test('a hand-back waits while the owner is speaking, then plays at the pause', () => {
  const held = queueHandback({ ...open, speaking: true }, [], 'The draft is sent.')
  assert.deepEqual(held, { held: ['The draft is sent.'], say: [] })
  const more = queueHandback({ ...open, speaking: true }, held.held, 'Still working.')
  assert.equal(more.say.length, 0)
  assert.deepEqual(queueHandback(open, more.held, ''), { held: [], say: ['The draft is sent.', 'Still working.'] })
})

test('a hand-back also waits while the call is speaking or thinking', () => {
  assert.equal(queueHandback({ ...open, playing: true }, [], 'Done.').say.length, 0)
  assert.equal(queueHandback({ ...open, busy: true }, [], 'Done.').say.length, 0)
  assert.deepEqual(queueHandback(open, [], 'Done.'), { held: [], say: ['Done.'] })
})

test('the voice log follows the bottom until the reader scrolls up', () => {
  assert.equal(nearBottom({ scrollHeight: 400, scrollTop: 320, clientHeight: 80 }), true)
  assert.equal(nearBottom({ scrollHeight: 800, scrollTop: 100, clientHeight: 80 }), false)
  assert.equal(nearBottom({ scrollHeight: 400, scrollTop: 250, clientHeight: 80 }), true)
  assert.equal(nearBottom({ scrollHeight: 200, scrollTop: 0, clientHeight: 200 }), true)
})
