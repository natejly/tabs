import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxExists } from '../renderer/src/lib/stagePanes'

test('a computer exists only once its box is created', () => {
  assert.deepEqual(['running', 'stopped', 'absent', 'unavailable', undefined].map(boxExists), [true, true, false, false, false])
})
