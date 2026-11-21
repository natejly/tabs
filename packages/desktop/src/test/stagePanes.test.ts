import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxExists } from '../renderer/src/lib/stagePanes'

test('a computer exists only once its box is created', () => {
  assert.deepEqual(['running', 'stopped', 'absent', 'unavailable', undefined].map(boxExists), [true, true, false, false, false])
})

test('the Coding (Sessions) tab sits right after Library in the pinned rail', async () => {
  const { PINNED_PANELS } = await import('../renderer/src/lib/stage')
  assert.deepEqual([...PINNED_PANELS], ['Details', 'Computer', 'Library', 'Sessions'])
})
