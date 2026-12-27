import assert from 'node:assert/strict'
import test from 'node:test'
import { copyName, toggled } from '../renderer/src/plugins/agents/names'

test('copyName: "X copy", then numbered, letter case ignored, and never over the 100 a name may have', () => {
  assert.equal(copyName('Scout', ['Scout']), 'Scout copy')
  assert.equal(copyName('Scout', ['Scout', 'SCOUT COPY', 'Scout copy 2']), 'Scout copy 3')
  assert.equal(copyName('v1.2', ['v1.2', 'v1.2 copy']), 'v1.2 copy 2')
  assert.ok(copyName('x'.repeat(100), [`${'x'.repeat(80)} copy`]).length <= 100)
})

test('toggled: a new set each time', () => {
  const a: ReadonlySet<number> = new Set([1])
  assert.deepEqual([...toggled(a, 2, true)], [1, 2])
  assert.deepEqual([...toggled(a, 1, false)], [])
  assert.deepEqual([...a], [1])
})
