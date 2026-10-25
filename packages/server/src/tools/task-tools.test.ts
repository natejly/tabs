import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTools } from './task.js'

test('parseTools: box_shell (also via terminal) brings the box screen, task is never granted', () => {
  assert.ok(parseTools(['terminal'])!.includes('computer'))
  assert.deepEqual(parseTools(['box_shell', 'task']), ['box_shell', 'computer'])
  assert.deepEqual(parseTools(['box_shell', 'computer']), ['box_shell', 'computer'])
  assert.deepEqual(parseTools(['deliver']), ['deliver'])
  assert.equal(parseTools(undefined), undefined)
})
