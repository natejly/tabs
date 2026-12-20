import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardDelay } from '../renderer/src/lib/hoverCard'

test('card delay runs 300 ms at pinned width to 800 ms at standard width, clamped', () => {
  assert.equal(cardDelay(40), 300)
  assert.equal(cardDelay(64), 300)
  assert.equal(cardDelay(128), 550)
  assert.equal(cardDelay(256), 800)
  assert.equal(cardDelay(900), 800)
})
